const express = require('express');
const { body, validationResult, query } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { videoUpload, handleUploadError, validateFileSize, videoSizeLimits } = require('../middleware/upload');

const prisma = new PrismaClient();
const router = express.Router();

// Obtener todos los cursos (públicos)
router.get('/', [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('search').optional().isString()
], async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const search = req.query.search || '';
    const skip = (page - 1) * limit;

    const where = {
      isPublished: true,
      ...(search && {
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } }
        ]
      })
    };

    const [courses, total] = await Promise.all([
      prisma.course.findMany({
        where,
        include: {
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
          },
          _count: {
            select: { enrollments: true }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.course.count({ where })
    ]);

    res.json({
      courses,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('Error al obtener cursos:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener curso por ID
router.get('/:id', async (req, res) => {
  try {
    const courseId = parseInt(req.params.id);
    
    if (isNaN(courseId) || courseId < 1) {
      return res.status(400).json({ 
        message: 'ID debe ser un número entero positivo'
      });
    }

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
        },
        quizzes: {
          include: {
            questions: true
          }
        },
        _count: {
          select: { enrollments: true }
        }
      }
    });

    if (!course) {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }

    // Si no está publicado, solo admin puede verlo
    if (!course.isPublished && (!req.user || req.user.role !== 'ADMIN')) {
      return res.status(403).json({ message: 'Curso no disponible' });
    }

    res.json(course);

  } catch (error) {
    console.error('Error al obtener curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Crear curso (solo admin)
router.post('/', authenticateToken, requireAdmin, [
  body('title').notEmpty().trim(),
  body('description').notEmpty().trim(),
  body('price').isFloat({ min: 0 }),
  body('imageUrl').optional().isURL()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const { title, description, price, imageUrl } = req.body;

    const course = await prisma.course.create({
      data: {
        title,
        description,
        price,
        imageUrl,
        isPublished: false
      },
      include: {
        modules: true,
        quizzes: true
      }
    });

    res.status(201).json({
      message: 'Curso creado exitosamente',
      course
    });

  } catch (error) {
    console.error('Error al crear curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Actualizar curso (solo admin)
router.put('/:id', authenticateToken, requireAdmin, [
  body('title').optional().notEmpty().trim(),
  body('description').optional().notEmpty().trim(),
  body('price').optional().isFloat({ min: 0 }),
  body('imageUrl').optional().isURL(),
  body('isPublished').optional().isBoolean()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const courseId = parseInt(req.params.id);
    const updateData = req.body;

    const course = await prisma.course.update({
      where: { id: courseId },
      data: updateData,
      include: {
        modules: {
          include: {
            videos: true
          }
        },
        quizzes: {
          include: {
            questions: true
          }
        }
      }
    });

    res.json({
      message: 'Curso actualizado exitosamente',
      course
    });

  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }
    console.error('Error al actualizar curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Eliminar curso (solo admin)
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const courseId = parseInt(req.params.id);

    await prisma.course.delete({
      where: { id: courseId }
    });

    res.json({ message: 'Curso eliminado exitosamente' });

  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }
    console.error('Error al eliminar curso:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Crear módulo (solo admin)
router.post('/:id/modules', authenticateToken, requireAdmin, [
  body('title').notEmpty().trim(),
  body('description').notEmpty().trim(),
  body('order').isInt({ min: 1 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const courseId = parseInt(req.params.id);
    const { title, description, order } = req.body;

    const module = await prisma.module.create({
      data: {
        title,
        description,
        order,
        courseId
      }
    });

    res.status(201).json({
      message: 'Módulo creado exitosamente',
      module
    });

  } catch (error) {
    console.error('Error al crear módulo:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Crear video (solo admin) - Con subida de archivo
router.post('/:courseId/modules/:moduleId/videos', 
  authenticateToken, 
  requireAdmin, 
  videoUpload,
  handleUploadError,
  validateFileSize(videoSizeLimits),
  [
    body('title').notEmpty().trim(),
    body('description').optional().trim(),
    body('duration').isInt({ min: 1, max: 7200 }), // Máximo 2 horas (7200 segundos)
    body('order').isInt({ min: 1 })
  ], 
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ 
          message: 'Datos de entrada inválidos',
          errors: errors.array()
        });
      }

      const { courseId, moduleId } = req.params;
      const { title, description, duration, order } = req.body;

      // Validación adicional de duración
      if (duration > 7200) {
        return res.status(400).json({ 
          message: 'La duración del video no puede exceder 2 horas (7200 segundos)' 
        });
      }

      // Verificar que el módulo pertenece al curso
      const module = await prisma.module.findFirst({
        where: {
          id: parseInt(moduleId),
          courseId: parseInt(courseId)
        }
      });

      if (!module) {
        return res.status(404).json({ message: 'Módulo no encontrado en este curso' });
      }

      // Obtener la URL del archivo subido
      let videoUrl = '';
      if (req.files && req.files.video && req.files.video[0]) {
        videoUrl = `/uploads/${req.files.video[0].filename}`;
      } else {
        return res.status(400).json({ message: 'Se requiere un archivo de video' });
      }

      const video = await prisma.video.create({
        data: {
          title,
          description,
          url: videoUrl,
          duration: parseInt(duration),
          order: parseInt(order),
          moduleId: parseInt(moduleId)
        }
      });

      res.status(201).json({
        message: 'Video creado exitosamente',
        video
      });

    } catch (error) {
      console.error('Error al crear video:', error);
      res.status(500).json({ message: 'Error interno del servidor' });
    }
  }
);

module.exports = router;
