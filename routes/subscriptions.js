const express = require('express');
const { body, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireStudent } = require('../middleware/auth');

const prisma = new PrismaClient();
const router = express.Router();

// Precio de suscripción mensual (en USD)
const SUBSCRIPTION_PRICE = 29.99;

// Contratar suscripción mensual
router.post('/subscribe', authenticateToken, requireStudent, [
  body('paymentMethod').notEmpty().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const userId = req.user.id;
    const { paymentMethod } = req.body;

    // Verificar si ya tiene una suscripción activa
    const existingSubscription = await prisma.subscription.findFirst({
      where: {
        userId,
        isActive: true,
        endDate: {
          gte: new Date()
        }
      }
    });

    if (existingSubscription) {
      return res.status(400).json({ 
        message: 'Ya tienes una suscripción activa' 
      });
    }

    // Calcular fechas
    const startDate = new Date();
    const endDate = new Date();
    endDate.setMonth(endDate.getMonth() + 1);

    // Aquí se implementaría la lógica de pago real
    // Por ahora, asumimos que el pago es exitoso
    console.log(`Pago procesado: $${SUBSCRIPTION_PRICE} por suscripción mensual`);

    // Crear suscripción
    const subscription = await prisma.subscription.create({
      data: {
        userId,
        startDate,
        endDate,
        isActive: true
      }
    });

    res.status(201).json({
      message: 'Suscripción activada exitosamente',
      subscription: {
        id: subscription.id,
        startDate: subscription.startDate,
        endDate: subscription.endDate,
        isActive: subscription.isActive,
        price: SUBSCRIPTION_PRICE
      }
    });

  } catch (error) {
    console.error('Error al contratar suscripción:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener estado de suscripción del usuario
router.get('/my-subscription', authenticateToken, requireStudent, async (req, res) => {
  try {
    const userId = req.user.id;

    const subscription = await prisma.subscription.findFirst({
      where: {
        userId,
        isActive: true
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!subscription) {
      return res.json({ 
        hasActiveSubscription: false,
        subscription: null 
      });
    }

    // Verificar si la suscripción sigue activa
    const isCurrentlyActive = subscription.endDate > new Date();
    
    if (!isCurrentlyActive) {
      // Desactivar suscripción expirada
      await prisma.subscription.update({
        where: { id: subscription.id },
        data: { isActive: false }
      });

      return res.json({ 
        hasActiveSubscription: false,
        subscription: null 
      });
    }

    res.json({
      hasActiveSubscription: true,
      subscription: {
        id: subscription.id,
        startDate: subscription.startDate,
        endDate: subscription.endDate,
        isActive: subscription.isActive,
        daysRemaining: Math.ceil((subscription.endDate - new Date()) / (1000 * 60 * 60 * 24))
      }
    });

  } catch (error) {
    console.error('Error al obtener suscripción:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Renovar suscripción
router.post('/renew', authenticateToken, requireStudent, [
  body('paymentMethod').notEmpty().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const userId = req.user.id;
    const { paymentMethod } = req.body;

    // Obtener suscripción actual
    const currentSubscription = await prisma.subscription.findFirst({
      where: {
        userId,
        isActive: true
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!currentSubscription) {
      return res.status(400).json({ 
        message: 'No tienes una suscripción activa para renovar' 
      });
    }

    // Verificar si la suscripción está próxima a expirar (últimos 7 días)
    const daysUntilExpiry = Math.ceil((currentSubscription.endDate - new Date()) / (1000 * 60 * 60 * 24));
    
    if (daysUntilExpiry > 7) {
      return res.status(400).json({ 
        message: 'Solo puedes renovar tu suscripción en los últimos 7 días antes del vencimiento' 
      });
    }

    // Procesar pago
    console.log(`Pago procesado: $${SUBSCRIPTION_PRICE} por renovación de suscripción`);

    // Extender la suscripción por un mes más
    const newEndDate = new Date(currentSubscription.endDate);
    newEndDate.setMonth(newEndDate.getMonth() + 1);

    const updatedSubscription = await prisma.subscription.update({
      where: { id: currentSubscription.id },
      data: { endDate: newEndDate }
    });

    res.json({
      message: 'Suscripción renovada exitosamente',
      subscription: {
        id: updatedSubscription.id,
        startDate: updatedSubscription.startDate,
        endDate: updatedSubscription.endDate,
        isActive: updatedSubscription.isActive,
        daysRemaining: Math.ceil((updatedSubscription.endDate - new Date()) / (1000 * 60 * 60 * 24))
      }
    });

  } catch (error) {
    console.error('Error al renovar suscripción:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Cancelar suscripción
router.delete('/cancel', authenticateToken, requireStudent, async (req, res) => {
  try {
    const userId = req.user.id;

    const subscription = await prisma.subscription.findFirst({
      where: {
        userId,
        isActive: true
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!subscription) {
      return res.status(404).json({ 
        message: 'No tienes una suscripción activa' 
      });
    }

    // Desactivar suscripción
    await prisma.subscription.update({
      where: { id: subscription.id },
      data: { isActive: false }
    });

    res.json({ 
      message: 'Suscripción cancelada exitosamente. Tendrás acceso hasta la fecha de vencimiento.' 
    });

  } catch (error) {
    console.error('Error al cancelar suscripción:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener todas las suscripciones (solo admin)
router.get('/all', authenticateToken, async (req, res) => {
  try {
    // Verificar permisos de admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Acceso denegado' });
    }

    const subscriptions = await prisma.subscription.findMany({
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
      orderBy: { createdAt: 'desc' }
    });

    res.json({ subscriptions });

  } catch (error) {
    console.error('Error al obtener suscripciones:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener estadísticas de suscripciones (solo admin)
router.get('/stats', authenticateToken, async (req, res) => {
  try {
    // Verificar permisos de admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Acceso denegado' });
    }

    const [
      totalSubscriptions,
      activeSubscriptions,
      expiredSubscriptions,
      revenueThisMonth
    ] = await Promise.all([
      prisma.subscription.count(),
      prisma.subscription.count({
        where: {
          isActive: true,
          endDate: { gte: new Date() }
        }
      }),
      prisma.subscription.count({
        where: {
          OR: [
            { isActive: false },
            { endDate: { lt: new Date() } }
          ]
        }
      }),
      prisma.subscription.count({
        where: {
          startDate: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      })
    ]);

    const monthlyRevenue = revenueThisMonth * SUBSCRIPTION_PRICE;

    res.json({
      totalSubscriptions,
      activeSubscriptions,
      expiredSubscriptions,
      revenueThisMonth: monthlyRevenue,
      subscriptionPrice: SUBSCRIPTION_PRICE
    });

  } catch (error) {
    console.error('Error al obtener estadísticas de suscripciones:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

module.exports = router;
