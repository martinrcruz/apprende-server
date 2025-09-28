const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const prisma = new PrismaClient();
const router = express.Router();

// Obtener estadísticas generales (solo admin)
router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { period = 'month' } = req.query;
    
    // Calcular fechas según el período
    const now = new Date();
    let startDate;
    
    switch (period) {
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'quarter':
        startDate = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        break;
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    // Estadísticas de usuarios
    const [totalUsers, activeUsers, newUsersThisMonth] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({
        where: {
          updatedAt: {
            gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
          }
        }
      }),
      prisma.user.count({
        where: {
          createdAt: {
            gte: startDate
          }
        }
      })
    ]);

    // Estadísticas de cursos
    const [totalCourses, publishedCourses, totalEnrollments] = await Promise.all([
      prisma.course.count(),
      prisma.course.count({ where: { isPublished: true } }),
      prisma.enrollment.count()
    ]);

    // Estadísticas de ingresos
    const enrollmentsWithRevenue = await prisma.enrollment.findMany({
      where: {
        createdAt: {
          gte: startDate
        }
      },
      include: {
        course: {
          select: {
            price: true
          }
        }
      }
    });

    const totalRevenue = enrollmentsWithRevenue.reduce((sum, enrollment) => {
      return sum + (enrollment.course.price || 0);
    }, 0);

    // Datos de inscripciones por período
    const enrollmentData = await getEnrollmentDataByPeriod(period);
    
    // Datos de ingresos por período
    const revenueData = await getRevenueDataByPeriod(period);

    // Top cursos por inscripciones
    const topCourses = await prisma.course.findMany({
      where: { isPublished: true },
      include: {
        _count: {
          select: { enrollments: true }
        }
      },
      orderBy: {
        enrollments: {
          _count: 'desc'
        }
      },
      take: 5
    });

    const courseStats = topCourses.map(course => ({
      name: course.title,
      enrollments: course._count.enrollments,
      revenue: course._count.enrollments * course.price,
      rating: 4.5 // Placeholder - implementar sistema de calificaciones
    }));

    // Tasa de retención (usuarios activos en los últimos 30 días)
    const usersActiveLast30Days = await prisma.user.count({
      where: {
        updatedAt: {
          gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
        }
      }
    });

    const retentionRate = totalUsers > 0 ? (usersActiveLast30Days / totalUsers) * 100 : 0;

    res.json({
      userStats: {
        total: totalUsers,
        active: activeUsers,
        newThisMonth: newUsersThisMonth,
        retention: Math.round(retentionRate * 10) / 10
      },
      courseStats,
      enrollmentData,
      revenueData,
      summary: {
        totalCourses,
        publishedCourses,
        totalEnrollments,
        totalRevenue: Math.round(totalRevenue * 100) / 100
      }
    });

  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Función auxiliar para obtener datos de inscripciones por período
async function getEnrollmentDataByPeriod(period) {
  const now = new Date();
  let labels = [];
  let data = [];

  switch (period) {
    case 'week':
      for (let i = 6; i >= 0; i--) {
        const date = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        labels.push(date.toLocaleDateString('es-ES', { weekday: 'short' }));
        
        const count = await prisma.enrollment.count({
          where: {
            createdAt: {
              gte: new Date(date.getFullYear(), date.getMonth(), date.getDate()),
              lt: new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
            }
          }
        });
        data.push(count);
      }
      break;

    case 'month':
      for (let i = 5; i >= 0; i--) {
        const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
        labels.push(date.toLocaleDateString('es-ES', { month: 'short' }));
        
        const count = await prisma.enrollment.count({
          where: {
            createdAt: {
              gte: date,
              lt: new Date(date.getFullYear(), date.getMonth() + 1, 1)
            }
          }
        });
        data.push(count);
      }
      break;

    case 'quarter':
      for (let i = 3; i >= 0; i--) {
        const quarter = Math.floor(now.getMonth() / 3) - i;
        const year = quarter < 0 ? now.getFullYear() - 1 : now.getFullYear();
        const month = quarter < 0 ? (quarter + 4) * 3 : quarter * 3;
        
        labels.push(`Q${quarter < 0 ? quarter + 4 : quarter + 1} ${year}`);
        
        const startDate = new Date(year, month, 1);
        const endDate = new Date(year, month + 3, 1);
        
        const count = await prisma.enrollment.count({
          where: {
            createdAt: {
              gte: startDate,
              lt: endDate
            }
          }
        });
        data.push(count);
      }
      break;

    case 'year':
      for (let i = 5; i >= 0; i--) {
        const year = now.getFullYear() - i;
        labels.push(year.toString());
        
        const count = await prisma.enrollment.count({
          where: {
            createdAt: {
              gte: new Date(year, 0, 1),
              lt: new Date(year + 1, 0, 1)
            }
          }
        });
        data.push(count);
      }
      break;
  }

  return { labels, data };
}

// Función auxiliar para obtener datos de ingresos por período
async function getRevenueDataByPeriod(period) {
  const now = new Date();
  let labels = [];
  let data = [];

  switch (period) {
    case 'week':
      for (let i = 6; i >= 0; i--) {
        const date = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        labels.push(date.toLocaleDateString('es-ES', { weekday: 'short' }));
        
        const enrollments = await prisma.enrollment.findMany({
          where: {
            createdAt: {
              gte: new Date(date.getFullYear(), date.getMonth(), date.getDate()),
              lt: new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
            }
          },
          include: {
            course: {
              select: { price: true }
            }
          }
        });
        
        const revenue = enrollments.reduce((sum, enrollment) => sum + (enrollment.course.price || 0), 0);
        data.push(Math.round(revenue * 100) / 100);
      }
      break;

    case 'month':
      for (let i = 5; i >= 0; i--) {
        const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
        labels.push(date.toLocaleDateString('es-ES', { month: 'short' }));
        
        const enrollments = await prisma.enrollment.findMany({
          where: {
            createdAt: {
              gte: date,
              lt: new Date(date.getFullYear(), date.getMonth() + 1, 1)
            }
          },
          include: {
            course: {
              select: { price: true }
            }
          }
        });
        
        const revenue = enrollments.reduce((sum, enrollment) => sum + (enrollment.course.price || 0), 0);
        data.push(Math.round(revenue * 100) / 100);
      }
      break;

    case 'quarter':
      for (let i = 3; i >= 0; i--) {
        const quarter = Math.floor(now.getMonth() / 3) - i;
        const year = quarter < 0 ? now.getFullYear() - 1 : now.getFullYear();
        const month = quarter < 0 ? (quarter + 4) * 3 : quarter * 3;
        
        labels.push(`Q${quarter < 0 ? quarter + 4 : quarter + 1} ${year}`);
        
        const startDate = new Date(year, month, 1);
        const endDate = new Date(year, month + 3, 1);
        
        const enrollments = await prisma.enrollment.findMany({
          where: {
            createdAt: {
              gte: startDate,
              lt: endDate
            }
          },
          include: {
            course: {
              select: { price: true }
            }
          }
        });
        
        const revenue = enrollments.reduce((sum, enrollment) => sum + (enrollment.course.price || 0), 0);
        data.push(Math.round(revenue * 100) / 100);
      }
      break;

    case 'year':
      for (let i = 5; i >= 0; i--) {
        const year = now.getFullYear() - i;
        labels.push(year.toString());
        
        const enrollments = await prisma.enrollment.findMany({
          where: {
            createdAt: {
              gte: new Date(year, 0, 1),
              lt: new Date(year + 1, 0, 1)
            }
          },
          include: {
            course: {
              select: { price: true }
            }
          }
        });
        
        const revenue = enrollments.reduce((sum, enrollment) => sum + (enrollment.course.price || 0), 0);
        data.push(Math.round(revenue * 100) / 100);
      }
      break;
  }

  return { labels, data };
}

module.exports = router;
