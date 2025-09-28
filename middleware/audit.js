const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// Middleware para logs de auditoría
const auditLog = (action, resource = null) => {
  return async (req, res, next) => {
    const originalSend = res.send;
    
    res.send = function(data) {
      // Solo registrar si la respuesta es exitosa (2xx)
      if (res.statusCode >= 200 && res.statusCode < 300) {
        logAuditEvent(req, action, resource, res.statusCode);
      }
      originalSend.call(this, data);
    };
    
    next();
  };
};

// Función para registrar eventos de auditoría
const logAuditEvent = async (req, action, resource, statusCode) => {
  try {
    const userId = req.user?.id || null;
    const userAgent = req.get('User-Agent') || '';
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    
    // Extraer información relevante de la petición
    const requestData = {
      method: req.method,
      url: req.originalUrl,
      userAgent,
      ip,
      statusCode,
      timestamp: new Date()
    };

    // Agregar datos específicos según la acción
    if (action === 'LOGIN' || action === 'LOGOUT') {
      requestData.email = req.body?.email || req.user?.email;
    } else if (action === 'CREATE_COURSE' || action === 'UPDATE_COURSE') {
      requestData.courseId = req.params?.id || req.body?.id;
      requestData.courseTitle = req.body?.title;
    } else if (action === 'ENROLL_COURSE') {
      requestData.courseId = req.params?.courseId;
    } else if (action === 'SUBMIT_QUIZ') {
      requestData.quizId = req.params?.quizId;
    } else if (action === 'GENERATE_CERTIFICATE') {
      requestData.courseId = req.params?.courseId;
    }

    // Registrar en consola (en producción se enviaría a un servicio de logging)
    console.log(`[AUDIT] ${action} - User: ${userId} - Resource: ${resource} - ${JSON.stringify(requestData)}`);
    
    // En una implementación real, se guardaría en base de datos
    // await prisma.auditLog.create({
    //   data: {
    //     userId,
    //     action,
    //     resource,
    //     requestData: JSON.stringify(requestData),
    //     timestamp: new Date()
    //   }
    // });
    
  } catch (error) {
    console.error('Error al registrar evento de auditoría:', error);
  }
};

// Middleware específico para diferentes acciones
const auditLogin = auditLog('LOGIN', 'AUTH');
const auditLogout = auditLog('LOGOUT', 'AUTH');
const auditCourseCreate = auditLog('CREATE_COURSE', 'COURSE');
const auditCourseUpdate = auditLog('UPDATE_COURSE', 'COURSE');
const auditCourseDelete = auditLog('DELETE_COURSE', 'COURSE');
const auditEnrollment = auditLog('ENROLL_COURSE', 'ENROLLMENT');
const auditQuizSubmit = auditLog('SUBMIT_QUIZ', 'QUIZ');
const auditCertificateGenerate = auditLog('GENERATE_CERTIFICATE', 'CERTIFICATE');
const auditSubscriptionCreate = auditLog('CREATE_SUBSCRIPTION', 'SUBSCRIPTION');
const auditSubscriptionCancel = auditLog('CANCEL_SUBSCRIPTION', 'SUBSCRIPTION');

module.exports = {
  auditLog,
  auditLogin,
  auditLogout,
  auditCourseCreate,
  auditCourseUpdate,
  auditCourseDelete,
  auditEnrollment,
  auditQuizSubmit,
  auditCertificateGenerate,
  auditSubscriptionCreate,
  auditSubscriptionCancel
};
