const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Crear directorio de uploads si no existe
const uploadDir = process.env.UPLOAD_PATH || './uploads';
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configuración de almacenamiento
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Generar nombre único para el archivo
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

// Filtro de archivos permitidos
const fileFilter = (req, file, cb) => {
  // Tipos de archivo permitidos
  const allowedTypes = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/ogg': '.ogg',
    'application/pdf': '.pdf',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-powerpoint': '.ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/plain': '.txt',
    'application/zip': '.zip',
    'application/x-rar-compressed': '.rar'
  };

  if (allowedTypes[file.mimetype]) {
    cb(null, true);
  } else {
    cb(new Error(`Tipo de archivo no permitido: ${file.mimetype}. Tipos permitidos: ${Object.keys(allowedTypes).join(', ')}`), false);
  }
};

// Límites de tamaño de archivo
const limits = {
  fileSize: parseInt(process.env.MAX_FILE_SIZE) || 50 * 1024 * 1024, // 50MB por defecto
  files: 10 // Máximo 10 archivos por request
};

// Configuración de multer
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: limits
});

// Middleware para manejar errores de multer
const handleUploadError = (error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        message: `Archivo demasiado grande. Tamaño máximo permitido: ${Math.round(limits.fileSize / (1024 * 1024))}MB`
      });
    }
    if (error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({
        message: `Demasiados archivos. Máximo permitido: ${limits.files} archivos`
      });
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({
        message: 'Campo de archivo inesperado'
      });
    }
  }
  
  if (error.message.includes('Tipo de archivo no permitido')) {
    return res.status(400).json({
      message: error.message
    });
  }
  
  next(error);
};

// Middleware para validar tamaño de archivo específico por tipo
const validateFileSize = (maxSizes = {}) => {
  return (req, res, next) => {
    if (!req.files && !req.file) {
      return next();
    }

    const files = req.files || [req.file];
    const errors = [];

    files.forEach(file => {
      const maxSize = maxSizes[file.mimetype] || limits.fileSize;
      if (file.size > maxSize) {
        errors.push(`El archivo ${file.originalname} excede el tamaño máximo permitido de ${Math.round(maxSize / (1024 * 1024))}MB`);
      }
    });

    if (errors.length > 0) {
      return res.status(400).json({
        message: 'Errores de validación de archivos',
        errors: errors
      });
    }

    next();
  };
};

// Configuraciones específicas por tipo de archivo
const imageUpload = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'avatar', maxCount: 1 },
  { name: 'courseImage', maxCount: 1 }
]);

const videoUpload = upload.fields([
  { name: 'video', maxCount: 1 }
]);

const documentUpload = upload.fields([
  { name: 'document', maxCount: 5 },
  { name: 'certificate', maxCount: 1 }
]);

// Límites específicos por tipo
const imageSizeLimits = {
  'image/jpeg': 5 * 1024 * 1024, // 5MB para imágenes
  'image/png': 5 * 1024 * 1024,
  'image/gif': 5 * 1024 * 1024,
  'image/webp': 5 * 1024 * 1024
};

const videoSizeLimits = {
  'video/mp4': 100 * 1024 * 1024, // 100MB para videos
  'video/webm': 100 * 1024 * 1024,
  'video/ogg': 100 * 1024 * 1024
};

const documentSizeLimits = {
  'application/pdf': 10 * 1024 * 1024, // 10MB para documentos
  'application/msword': 10 * 1024 * 1024,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 10 * 1024 * 1024,
  'application/vnd.ms-powerpoint': 10 * 1024 * 1024,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 10 * 1024 * 1024,
  'application/vnd.ms-excel': 10 * 1024 * 1024,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 10 * 1024 * 1024
};

module.exports = {
  upload,
  imageUpload,
  videoUpload,
  documentUpload,
  handleUploadError,
  validateFileSize,
  imageSizeLimits,
  videoSizeLimits,
  documentSizeLimits
};
