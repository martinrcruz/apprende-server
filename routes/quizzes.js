const express = require('express');
const { body, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireStudent, requireAdmin } = require('../middleware/auth');

const prisma = new PrismaClient();
const router = express.Router();

// Crear cuestionario (solo admin)
router.post('/course/:courseId', authenticateToken, requireAdmin, [
  body('title').notEmpty().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const courseId = parseInt(req.params.courseId);
    const { title } = req.body;

    // Verificar que el curso existe
    const course = await prisma.course.findUnique({
      where: { id: courseId }
    });

    if (!course) {
      return res.status(404).json({ message: 'Curso no encontrado' });
    }

    const quiz = await prisma.quiz.create({
      data: {
        title,
        courseId
      }
    });

    res.status(201).json({
      message: 'Cuestionario creado exitosamente',
      quiz
    });

  } catch (error) {
    console.error('Error al crear cuestionario:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Agregar pregunta al cuestionario (solo admin)
router.post('/:quizId/questions', authenticateToken, requireAdmin, [
  body('question').notEmpty().trim(),
  body('optionA').notEmpty().trim(),
  body('optionB').notEmpty().trim(),
  body('optionC').notEmpty().trim(),
  body('optionD').notEmpty().trim(),
  body('correctAnswer').isIn(['A', 'B', 'C', 'D'])
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const quizId = parseInt(req.params.quizId);
    const { question, optionA, optionB, optionC, optionD, correctAnswer } = req.body;

    // Verificar que el cuestionario existe
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: true
      }
    });

    if (!quiz) {
      return res.status(404).json({ message: 'Cuestionario no encontrado' });
    }

    // Verificar que no exceda 10 preguntas
    if (quiz.questions.length >= 10) {
      return res.status(400).json({ message: 'El cuestionario no puede tener más de 10 preguntas' });
    }

    const questionData = await prisma.question.create({
      data: {
        question,
        optionA,
        optionB,
        optionC,
        optionD,
        correctAnswer,
        quizId
      }
    });

    res.status(201).json({
      message: 'Pregunta agregada exitosamente',
      question: questionData
    });

  } catch (error) {
    console.error('Error al agregar pregunta:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener cuestionario del curso
router.get('/course/:courseId', authenticateToken, requireStudent, async (req, res) => {
  try {
    const courseId = parseInt(req.params.courseId);
    const userId = req.user.id;

    // Verificar acceso al curso
    const hasAccess = await checkCourseAccess(userId, courseId);
    if (!hasAccess) {
      return res.status(403).json({ message: 'No tienes acceso a este curso' });
    }

    const quiz = await prisma.quiz.findFirst({
      where: { courseId },
      include: {
        questions: {
          select: {
            id: true,
            question: true,
            optionA: true,
            optionB: true,
            optionC: true,
            optionD: true
            // No incluir correctAnswer para el estudiante
          }
        }
      }
    });

    if (!quiz) {
      return res.status(404).json({ message: 'Cuestionario no encontrado para este curso' });
    }

    res.json(quiz);

  } catch (error) {
    console.error('Error al obtener cuestionario:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Enviar respuestas del cuestionario
router.post('/:quizId/submit', authenticateToken, requireStudent, [
  body('answers').isArray({ min: 1 }),
  body('answers.*.questionId').isInt(),
  body('answers.*.selectedAnswer').isIn(['A', 'B', 'C', 'D'])
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ 
        message: 'Datos de entrada inválidos',
        errors: errors.array()
      });
    }

    const quizId = parseInt(req.params.quizId);
    const userId = req.user.id;
    const { answers } = req.body;

    // Verificar que el cuestionario existe
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        course: true,
        questions: true
      }
    });

    if (!quiz) {
      return res.status(404).json({ message: 'Cuestionario no encontrado' });
    }

    // Verificar acceso al curso
    const hasAccess = await checkCourseAccess(userId, quiz.course.id);
    if (!hasAccess) {
      return res.status(403).json({ message: 'No tienes acceso a este curso' });
    }

    // Verificar si puede intentar el cuestionario (2 horas de espera si falló)
    const lastAttempt = await prisma.quizAttempt.findFirst({
      where: {
        userId,
        quizId
      },
      orderBy: { attemptedAt: 'desc' }
    });

    if (lastAttempt) {
      const timeSinceLastAttempt = new Date() - new Date(lastAttempt.attemptedAt);
      const twoHours = 2 * 60 * 60 * 1000; // 2 horas en milisegundos

      if (timeSinceLastAttempt < twoHours) {
        const remainingTime = Math.ceil((twoHours - timeSinceLastAttempt) / (1000 * 60)); // en minutos
        return res.status(429).json({ 
          message: `Debes esperar ${remainingTime} minutos antes de intentar nuevamente` 
        });
      }
    }

    // Verificar que todas las preguntas fueron respondidas
    if (answers.length !== quiz.questions.length) {
      return res.status(400).json({ 
        message: 'Debes responder todas las preguntas' 
      });
    }

    // Procesar respuestas
    let correctAnswers = 0;
    const attemptResults = [];

    for (const answer of answers) {
      const question = quiz.questions.find(q => q.id === answer.questionId);
      if (!question) {
        return res.status(400).json({ message: 'Pregunta no válida' });
      }

      const isCorrect = answer.selectedAnswer === question.correctAnswer;
      if (isCorrect) {
        correctAnswers++;
      }

      // Guardar intento
      const attempt = await prisma.quizAttempt.create({
        data: {
          userId,
          quizId,
          questionId: answer.questionId,
          selectedAnswer: answer.selectedAnswer,
          isCorrect
        }
      });

      attemptResults.push({
        questionId: answer.questionId,
        selectedAnswer: answer.selectedAnswer,
        correctAnswer: question.correctAnswer,
        isCorrect
      });
    }

    const score = Math.round((correctAnswers / quiz.questions.length) * 100);
    const passed = score >= 70; // 70% para aprobar

    res.json({
      message: passed ? '¡Felicitaciones! Has aprobado el cuestionario' : 'No has alcanzado la puntuación mínima',
      score,
      correctAnswers,
      totalQuestions: quiz.questions.length,
      passed,
      results: attemptResults,
      canRetry: !passed
    });

  } catch (error) {
    console.error('Error al enviar cuestionario:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener historial de intentos del usuario
router.get('/:quizId/attempts', authenticateToken, requireStudent, async (req, res) => {
  try {
    const quizId = parseInt(req.params.quizId);
    const userId = req.user.id;

    const attempts = await prisma.quizAttempt.findMany({
      where: {
        userId,
        quizId
      },
      include: {
        question: {
          select: {
            id: true,
            question: true,
            correctAnswer: true
          }
        }
      },
      orderBy: { attemptedAt: 'desc' }
    });

    // Agrupar por intento (fecha)
    const groupedAttempts = {};
    attempts.forEach(attempt => {
      const dateKey = attempt.attemptedAt.toISOString().split('T')[0];
      if (!groupedAttempts[dateKey]) {
        groupedAttempts[dateKey] = {
          date: dateKey,
          attempts: [],
          correctAnswers: 0,
          totalQuestions: 0
        };
      }
      groupedAttempts[dateKey].attempts.push(attempt);
      if (attempt.isCorrect) {
        groupedAttempts[dateKey].correctAnswers++;
      }
      groupedAttempts[dateKey].totalQuestions++;
    });

    // Calcular puntuaciones
    const attemptHistory = Object.values(groupedAttempts).map(group => ({
      ...group,
      score: Math.round((group.correctAnswers / group.totalQuestions) * 100),
      passed: group.correctAnswers / group.totalQuestions >= 0.7
    }));

    res.json({ attemptHistory });

  } catch (error) {
    console.error('Error al obtener historial de intentos:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// Obtener estadísticas del cuestionario (solo admin)
router.get('/:quizId/stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const quizId = parseInt(req.params.quizId);

    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        course: true,
        questions: true,
        attempts: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true
              }
            }
          }
        }
      }
    });

    if (!quiz) {
      return res.status(404).json({ message: 'Cuestionario no encontrado' });
    }

    // Calcular estadísticas
    const totalAttempts = quiz.attempts.length;
    const uniqueUsers = new Set(quiz.attempts.map(a => a.userId)).size;
    
    // Agrupar por usuario para calcular puntuaciones
    const userScores = {};
    quiz.attempts.forEach(attempt => {
      if (!userScores[attempt.userId]) {
        userScores[attempt.userId] = {
          user: attempt.user,
          correctAnswers: 0,
          totalQuestions: 0
        };
      }
      if (attempt.isCorrect) {
        userScores[attempt.userId].correctAnswers++;
      }
      userScores[attempt.userId].totalQuestions++;
    });

    // Calcular puntuaciones finales
    const finalScores = Object.values(userScores).map(userScore => ({
      user: userScore.user,
      score: Math.round((userScore.correctAnswers / userScore.totalQuestions) * 100),
      passed: userScore.correctAnswers / userScore.totalQuestions >= 0.7
    }));

    const passedUsers = finalScores.filter(s => s.passed).length;
    const averageScore = finalScores.length > 0 
      ? Math.round(finalScores.reduce((sum, s) => sum + s.score, 0) / finalScores.length)
      : 0;

    res.json({
      quizId: quiz.id,
      quizTitle: quiz.title,
      courseTitle: quiz.course.title,
      totalQuestions: quiz.questions.length,
      totalAttempts,
      uniqueUsers,
      passedUsers,
      averageScore,
      userScores: finalScores
    });

  } catch (error) {
    console.error('Error al obtener estadísticas del cuestionario:', error);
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
