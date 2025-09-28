const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireStudent } = require('../middleware/auth');

const prisma = new PrismaClient();
const router = express.Router();

// Inscribirse en un curso
router.post('/:courseId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const courseId = parseInt(req.params.courseId);
    const userId = req.user.id;

    // Verificar que el curso existe y está publicado
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, isPublished: true, price: true }
    });

    if (!course || !course.isPublished) {
      return res.status(404).json({ message: 'Curso no encontrado o no disponible' });
    }

    // Verificar si ya está inscrito
    const existingEnrollment = await prisma.enrollment.findUnique({
      where: {
        userId_courseId: {
          userId,
          courseId
        }
      }
    });

    if (existingEnrollment) {
      return res.status(400).json({ message: 'Ya estás inscrito en este curso' });
    }

    // Verificar si tiene suscripción activa
    const activeSubscription = await prisma.subscription.findFirst({
      where: {
        userId,
        isActive: true,
        endDate: {
          gte: new Date()
        }
      }
    });

    // Si no tiene suscripción, debe pagar el curso
    if (!activeSubscription) {
      // Aquí se implementaría la lógica de pago
      // Por ahora, asumimos que el pago es exitoso
      console.log(`Pago procesado: $${course.price} por el curso ${courseId}`);
    }

    // Crear inscripción
    const enrollment = await prisma.enrollment.create({
      data: {
        userId,
        courseId
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true,
            price: true,
            imageUrl: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Inscripción exitosa',
      enrollment
    });

  } catch (error) {
    console.error('Error al inscribirse en curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener inscripciones del usuario
router.get('/my-enrollments', authenticateToken, requireStudent, async (req, res) => {
  try {
    const userId = req.user.id;

    const enrollments = await prisma.enrollment.findMany({
      where: { userId, isActive: true },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            description: true,
            price: true,
            imageUrl: true,
            modules: {
              select: {
                id: true,
                title: true,
                order: true,
                _count: {
                  select: { videos: true }
                }
              },
              orderBy: { order: 'asc' }
            }
          }
        }
      },
      orderBy: { enrolledAt: 'desc' }
    });

    res.json({ enrollments });

  } catch (error) {
    console.error('Error al obtener inscripciones:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener todos los estudiantes inscritos en un curso (solo admin)
router.get('/course/:courseId/students', authenticateToken, async (req, res) => {
  try {
    // Verificar permisos de admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Acceso denegado' });
    }

    const courseId = parseInt(req.params.courseId);

    const enrollments = await prisma.enrollment.findMany({
      where: { courseId, isActive: true },
      include: {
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
      orderBy: { enrolledAt: 'desc' }
    });

    res.json({ enrollments });

  } catch (error) {
    console.error('Error al obtener estudiantes del curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener estadísticas de inscripciones (solo admin)
router.get('/stats', authenticateToken, async (req, res) => {
  try {
    // Verificar permisos de admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Acceso denegado' });
    }

    const [
      totalEnrollments,
      enrollmentsThisMonth,
      topCourses,
      recentEnrollments
    ] = await Promise.all([
      prisma.enrollment.count({
        where: { isActive: true }
      }),
      prisma.enrollment.count({
        where: {
          isActive: true,
          enrolledAt: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      }),
      prisma.enrollment.groupBy({
        by: ['courseId'],
        where: { isActive: true },
        _count: { courseId: true },
        orderBy: { _count: { courseId: 'desc' } },
        take: 5
      }),
      prisma.enrollment.findMany({
        where: { isActive: true },
        include: {
          user: {
            select: {
              firstName: true,
              lastName: true,
              email: true
            }
          },
          course: {
            select: {
              title: true
            }
          }
        },
        orderBy: { enrolledAt: 'desc' },
        take: 10
      })
    ]);

    // Obtener detalles de los cursos más populares
    const topCoursesWithDetails = await Promise.all(
      topCourses.map(async (item) => {
        const course = await prisma.course.findUnique({
          where: { id: item.courseId },
          select: { id: true, title: true, price: true }
        });
        return {
          ...course,
          enrollments: item._count.courseId
        };
      })
    );

    res.json({
      totalEnrollments,
      enrollmentsThisMonth,
      topCourses: topCoursesWithDetails,
      recentEnrollments
    });

  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Cancelar inscripción
router.delete('/:courseId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const courseId = parseInt(req.params.courseId);
    const userId = req.user.id;

    const enrollment = await prisma.enrollment.findUnique({
      where: {
        userId_courseId: {
          userId,
          courseId
        }
      }
    });

    if (!enrollment) {
      return res.status(404).json({ message: 'Inscripción no encontrada' });
    }

    await prisma.enrollment.update({
      where: {
        userId_courseId: {
          userId,
          courseId
        }
      },
      data: { isActive: false }
    });

    res.json({ message: 'Inscripción cancelada exitosamente' });

  } catch (error) {
    console.error('Error al cancelar inscripción:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

module.exports = router;
