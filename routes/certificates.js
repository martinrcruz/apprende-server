const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireStudent, requireAdmin } = require('../middleware/auth');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const prisma = new PrismaClient();
const router = express.Router();

// Generar certificado para un curso completado
router.post('/course/:courseId/generate', authenticateToken, requireStudent, async (req, res) => {
  try {
    const courseId = parseInt(req.params.courseId);
    const userId = req.user.id;

    // Verificar acceso al curso
    const hasAccess = await checkCourseAccess(userId, courseId);
    if (!hasAccess) {
      return res.status(403).json({ message: 'No tienes acceso a este curso' });
    }

    // Verificar si ya tiene certificado
    const existingCertificate = await prisma.certificate.findUnique({
      where: {
        userId_courseId: {
          userId,
          courseId
        }
      }
    });

    if (existingCertificate) {
      return res.json({
        message: 'Ya tienes un certificado para este curso',
        certificate: existingCertificate
      });
    }

    // Obtener curso y verificar que existe
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      include: {
        modules: {
          include: {
            videos: true
          }
        },
        quizzes: true
      }
    });

    if (!course) {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }

    // Verificar que el curso esté completo
    const totalVideos = course.modules.reduce((total, module) => total + module.videos.length, 0);
    const completedVideos = await prisma.progress.count({
      where: {
        userId,
        courseId,
        videoId: { not: null },
        completedAt: { not: null }
      }
    });

    if (completedVideos < totalVideos) {
      return res.status(400).json({ 
        message: 'Debes completar todos los videos del curso para obtener el certificado' 
      });
    }

    // Verificar que haya aprobado el cuestionario
    if (course.quizzes.length > 0) {
      const quiz = course.quizzes[0]; // Asumimos un cuestionario por curso
      
      const quizAttempts = await prisma.quizAttempt.findMany({
        where: {
          userId,
          quizId: quiz.id
        },
        include: {
          question: true
        }
      });

      if (quizAttempts.length === 0) {
        return res.status(400).json({ 
          message: 'Debes completar el cuestionario para obtener el certificado' 
        });
      }

      // Calcular puntuación
      const correctAnswers = quizAttempts.filter(attempt => attempt.isCorrect).length;
      const score = Math.round((correctAnswers / quiz.questions.length) * 100);
      
      if (score < 70) {
        return res.status(400).json({ 
          message: 'Debes aprobar el cuestionario (70% mínimo) para obtener el certificado' 
        });
      }
    }

    // Obtener datos del usuario
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true
      }
    });

    // Generar PDF del certificado
    const certificateFileName = `certificate-${userId}-${courseId}-${Date.now()}.pdf`;
    const certificatePath = path.join(process.env.UPLOAD_PATH || './uploads', 'certificates', certificateFileName);
    
    // Crear directorio si no existe
    const certificateDir = path.dirname(certificatePath);
    if (!fs.existsSync(certificateDir)) {
      fs.mkdirSync(certificateDir, { recursive: true });
    }

    // Generar el PDF
    await generateCertificatePDF(certificatePath, user, course);

    // Crear registro en la base de datos
    const certificate = await prisma.certificate.create({
      data: {
        userId,
        courseId,
        certificateUrl: `/uploads/certificates/${certificateFileName}`
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true
          }
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true
          }
        }
      }
    });

    res.status(201).json({
      message: '¡Felicitaciones! Has obtenido tu certificado',
      certificate
    });

  } catch (error) {
    console.error('Error al generar certificado:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener certificados del usuario
router.get('/my-certificates', authenticateToken, requireStudent, async (req, res) => {
  try {
    const userId = req.user.id;

    const certificates = await prisma.certificate.findMany({
      where: { userId },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true,
            imageUrl: true
          }
        }
      },
      orderBy: { issuedAt: 'desc' }
    });

    res.json({ certificates });

  } catch (error) {
    console.error('Error al obtener certificados:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener certificado específico
router.get('/:certificateId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const certificateId = parseInt(req.params.certificateId);
    const userId = req.user.id;

    const certificate = await prisma.certificate.findFirst({
      where: {
        id: certificateId,
        userId
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true,
            imageUrl: true
          }
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true
          }
        }
      }
    });

    if (!certificate) {
      return res.status(404).json({ message: 'Certificado no encontrado' });
    }

    res.json({ certificate });

  } catch (error) {
    console.error('Error al obtener certificado:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Verificar certificado (público)
router.get('/verify/:certificateId', async (req, res) => {
  try {
    const certificateId = parseInt(req.params.certificateId);

    const certificate = await prisma.certificate.findUnique({
      where: { id: certificateId },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true
          }
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true
          }
        }
      }
    });

    if (!certificate) {
      return res.status(404).json({ 
        message: 'Certificado no encontrado',
        valid: false 
      });
    }

    res.json({
      valid: true,
      certificate: {
        id: certificate.id,
        issuedAt: certificate.issuedAt,
        course: certificate.course,
        user: certificate.user
      }
    });

  } catch (error) {
    console.error('Error al verificar certificado:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener todos los certificados (solo admin)
router.get('/admin/all', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const certificates = await prisma.certificate.findMany({
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true
          }
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            username: true
          }
        }
      },
      orderBy: { issuedAt: 'desc' }
    });

    res.json({ certificates });

  } catch (error) {
    console.error('Error al obtener certificados:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener estadísticas de certificados (solo admin)
router.get('/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const [
      totalCertificates,
      certificatesThisMonth,
      certificatesByCourse,
      recentCertificates
    ] = await Promise.all([
      prisma.certificate.count(),
      prisma.certificate.count({
        where: {
          issuedAt: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      }),
      prisma.certificate.groupBy({
        by: ['courseId'],
        _count: { courseId: true },
        orderBy: { _count: { courseId: 'desc' } },
        take: 5
      }),
      prisma.certificate.findMany({
        include: {
          course: {
            select: {
              title: true
            }
          },
          user: {
            select: {
              firstName: true,
              lastName: true,
              email: true
            }
          }
        },
        orderBy: { issuedAt: 'desc' },
        take: 10
      })
    ]);

    // Obtener detalles de los cursos con más certificados
    const topCourses = await Promise.all(
      certificatesByCourse.map(async (item) => {
        const course = await prisma.course.findUnique({
          where: { id: item.courseId },
          select: { id: true, title: true }
        });
        return {
          ...course,
          certificateCount: item._count.courseId
        };
      })
    );

    res.json({
      totalCertificates,
      certificatesThisMonth,
      topCourses,
      recentCertificates
    });

  } catch (error) {
    console.error('Error al obtener estadísticas de certificados:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Función para generar PDF del certificado
async function generateCertificatePDF(filePath, user, course) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: {
        top: 50,
        bottom: 50,
        left: 50,
        right: 50
      }
    });

    // Crear stream de escritura
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    // Configurar fuentes y colores
    const primaryColor = '#2c3e50';
    const secondaryColor = '#3498db';
    const accentColor = '#e74c3c';

    // Fondo decorativo
    doc.rect(0, 0, doc.page.width, doc.page.height)
       .fill('#f8f9fa');

    // Borde decorativo
    doc.rect(30, 30, doc.page.width - 60, doc.page.height - 60)
       .lineWidth(3)
       .stroke(primaryColor);

    // Título principal
    doc.fontSize(36)
       .fillColor(primaryColor)
       .text('CERTIFICADO DE COMPLETACIÓN', 0, 80, { align: 'center' });

    // Subtítulo
    doc.fontSize(18)
       .fillColor(secondaryColor)
       .text('Este certificado acredita que', 0, 140, { align: 'center' });

    // Nombre del estudiante
    doc.fontSize(28)
       .fillColor(accentColor)
       .text(`${user.firstName} ${user.lastName}`, 0, 180, { align: 'center' });

    // Texto de completación
    doc.fontSize(16)
       .fillColor(primaryColor)
       .text('ha completado exitosamente el curso', 0, 230, { align: 'center' });

    // Nombre del curso
    doc.fontSize(24)
       .fillColor(secondaryColor)
       .text(`"${course.title}"`, 0, 270, { align: 'center' });

    // Descripción del curso (si existe)
    if (course.description) {
      doc.fontSize(12)
         .fillColor('#666')
         .text(course.description, 100, 320, { 
           align: 'center',
           width: doc.page.width - 200,
           lineGap: 5
         });
    }

    // Fecha de emisión
    const currentDate = new Date().toLocaleDateString('es-ES', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    doc.fontSize(14)
       .fillColor(primaryColor)
       .text(`Emitido el ${currentDate}`, 0, 420, { align: 'center' });

    // ID del certificado
    const certificateId = `ID: ${user.id}-${course.id}-${Date.now()}`;
    doc.fontSize(10)
       .fillColor('#999')
       .text(certificateId, 0, 460, { align: 'center' });

    // Pie de página con información de verificación
    doc.fontSize(10)
       .fillColor('#666')
       .text('Este certificado puede ser verificado en nuestro sitio web', 0, 500, { align: 'center' });

    // Decoración adicional
    doc.circle(doc.page.width / 2, 100, 20)
       .lineWidth(2)
       .stroke(secondaryColor);

    doc.circle(doc.page.width / 2, 100, 15)
       .lineWidth(1)
       .stroke(accentColor);

    // Finalizar el documento
    doc.end();

    stream.on('finish', () => {
      resolve();
    });

    stream.on('error', (error) => {
      reject(error);
    });
  });
}

// Función auxiliar para verificar acceso al curso
async function checkCourseAccess(userId, courseId) {
  // Verificar si está inscrito en el curso
  const enrollment = await prisma.enrollment.findUnique({
    where: {
      userId_courseId: {
        userId,
        courseId
      }
    }
  });

  if (enrollment && enrollment.isActive) {
    return true;
  }

  // Verificar si tiene suscripción activa
  const subscription = await prisma.subscription.findFirst({
    where: {
      userId,
      isActive: true,
      endDate: {
        gte: new Date()
      }
    }
  });

  return !!subscription;
}

module.exports = router;
