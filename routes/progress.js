const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireStudent } = require('../middleware/auth');

const prisma = new PrismaClient();
const router = express.Router();

// Marcar progreso de video como completado
router.post('/video/:videoId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const videoId = parseInt(req.params.videoId);
    const userId = req.user.id;

    // Verificar que el video existe
    const video = await prisma.video.findUnique({
      where: { id: videoId },
      include: {
        module: {
          include: {
            course: true
          }
        }
      }
    });

    if (!video) {
      return res.status(404).json({ message: 'Video no encontrado' });
    }

    // Verificar que el usuario tiene acceso al curso
    const hasAccess = await checkCourseAccess(userId, video.module.course.id);
    if (!hasAccess) {
      return res.status(403).json({ message: 'No tienes acceso a este curso' });
    }

    // Verificar si ya está marcado como completado
    const existingProgress = await prisma.progress.findUnique({
      where: {
        userId_courseId_moduleId_videoId: {
          userId,
          courseId: video.module.course.id,
          moduleId: video.module.id,
          videoId
        }
      }
    });

    if (existingProgress) {
      return res.json({ 
        message: 'Progreso ya registrado',
        progress: existingProgress 
      });
    }

    // Crear progreso
    const progress = await prisma.progress.create({
      data: {
        userId,
        courseId: video.module.course.id,
        moduleId: video.module.id,
        videoId,
        completedAt: new Date()
      }
    });

    res.status(201).json({
      message: 'Progreso registrado exitosamente',
      progress
    });

  } catch (error) {
    console.error('Error al registrar progreso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener progreso del usuario en un curso
router.get('/course/:courseId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const courseId = parseInt(req.params.courseId);
    const userId = req.user.id;

    // Verificar acceso al curso
    const hasAccess = await checkCourseAccess(userId, courseId);
    if (!hasAccess) {
      return res.status(403).json({ message: 'No tienes acceso a este curso' });
    }

    // Obtener curso con módulos y videos
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      include: {
        modules: {
          include: {
            videos: {
              orderBy: { order: 'asc' }
            }
          },
          orderBy: { order: 'asc' }
        }
      }
    });

    if (!course) {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }

    // Obtener progreso del usuario
    const progress = await prisma.progress.findMany({
      where: {
        userId,
        courseId
      }
    });

    // Calcular estadísticas de progreso
    const totalVideos = course.modules.reduce((total, module) => total + module.videos.length, 0);
    const completedVideos = progress.filter(p => p.videoId && p.completedAt).length;
    const progressPercentage = totalVideos > 0 ? Math.round((completedVideos / totalVideos) * 100) : 0;

    // Estructurar progreso por módulo
    const moduleProgress = course.modules.map(module => {
      const moduleProgressData = progress.filter(p => p.moduleId === module.id);
      const completedModuleVideos = moduleProgressData.filter(p => p.videoId && p.completedAt).length;
      const moduleProgressPercentage = module.videos.length > 0 
        ? Math.round((completedModuleVideos / module.videos.length) * 100) 
        : 0;

      return {
        moduleId: module.id,
        moduleTitle: module.title,
        totalVideos: module.videos.length,
        completedVideos: completedModuleVideos,
        progressPercentage: moduleProgressPercentage,
        videos: module.videos.map(video => {
          const videoProgress = progress.find(p => p.videoId === video.id);
          return {
            videoId: video.id,
            title: video.title,
            duration: video.duration,
            isCompleted: !!videoProgress?.completedAt,
            completedAt: videoProgress?.completedAt
          };
        })
      };
    });

    res.json({
      courseId: course.id,
      courseTitle: course.title,
      totalVideos,
      completedVideos,
      progressPercentage,
      moduleProgress
    });

  } catch (error) {
    console.error('Error al obtener progreso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener resumen de progreso del usuario
router.get('/summary', authenticateToken, requireStudent, async (req, res) => {
  try {
    const userId = req.user.id;

    // Obtener todos los cursos del usuario
    const enrollments = await prisma.enrollment.findMany({
      where: { userId, isActive: true },
      include: {
        course: {
          include: {
            modules: {
              include: {
                videos: true
              }
            }
          }
        }
      }
    });

    // Calcular progreso para cada curso
    const courseProgress = await Promise.all(
      enrollments.map(async (enrollment) => {
        const progress = await prisma.progress.findMany({
          where: {
            userId,
            courseId: enrollment.course.id
          }
        });

        const totalVideos = enrollment.course.modules.reduce(
          (total, module) => total + module.videos.length, 
          0
        );
        const completedVideos = progress.filter(p => p.videoId && p.completedAt).length;
        const progressPercentage = totalVideos > 0 
          ? Math.round((completedVideos / totalVideos) * 100) 
          : 0;

        return {
          courseId: enrollment.course.id,
          courseTitle: enrollment.course.title,
          courseImage: enrollment.course.imageUrl,
          totalVideos,
          completedVideos,
          progressPercentage,
          enrolledAt: enrollment.enrolledAt,
          lastActivity: progress.length > 0 
            ? progress.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0].updatedAt
            : enrollment.enrolledAt
        };
      })
    );

    // Ordenar por última actividad
    courseProgress.sort((a, b) => new Date(b.lastActivity) - new Date(a.lastActivity));

    // Calcular estadísticas generales
    const totalCourses = courseProgress.length;
    const completedCourses = courseProgress.filter(c => c.progressPercentage === 100).length;
    const inProgressCourses = courseProgress.filter(c => c.progressPercentage > 0 && c.progressPercentage < 100).length;
    const notStartedCourses = courseProgress.filter(c => c.progressPercentage === 0).length;

    res.json({
      totalCourses,
      completedCourses,
      inProgressCourses,
      notStartedCourses,
      courses: courseProgress
    });

  } catch (error) {
    console.error('Error al obtener resumen de progreso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener progreso de todos los estudiantes en un curso (solo admin)
router.get('/course/:courseId/students', authenticateToken, async (req, res) => {
  try {
    // Verificar permisos de admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Acceso denegado' });
    }

    const courseId = parseInt(req.params.courseId);

    // Obtener todos los estudiantes inscritos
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
      }
    });

    // Obtener curso con módulos y videos
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      include: {
        modules: {
          include: {
            videos: true
          }
        }
      }
    });

    if (!course) {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }

    const totalVideos = course.modules.reduce((total, module) => total + module.videos.length, 0);

    // Calcular progreso para cada estudiante
    const studentProgress = await Promise.all(
      enrollments.map(async (enrollment) => {
        const progress = await prisma.progress.findMany({
          where: {
            userId: enrollment.user.id,
            courseId
          }
        });

        const completedVideos = progress.filter(p => p.videoId && p.completedAt).length;
        const progressPercentage = totalVideos > 0 
          ? Math.round((completedVideos / totalVideos) * 100) 
          : 0;

        return {
          userId: enrollment.user.id,
          firstName: enrollment.user.firstName,
          lastName: enrollment.user.lastName,
          email: enrollment.user.email,
          username: enrollment.user.username,
          enrolledAt: enrollment.enrolledAt,
          totalVideos,
          completedVideos,
          progressPercentage,
          lastActivity: progress.length > 0 
            ? progress.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0].updatedAt
            : enrollment.enrolledAt
        };
      })
    );

    res.json({
      courseId: course.id,
      courseTitle: course.title,
      totalVideos,
      studentProgress
    });

  } catch (error) {
    console.error('Error al obtener progreso de estudiantes:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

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
