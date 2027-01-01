const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOAD_DIR = path.resolve(__dirname, '../../uploads/tasks');
const ATTENDANCE_UPLOAD_DIR = path.resolve(__dirname, '../../uploads/attendance');

function ensureUploadDir(dir = UPLOAD_DIR) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const ALLOWED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.csv', '.txt', '.ppt', '.pptx', '.zip',
]);

const storage = multer.diskStorage({
  destination(req, file, cb) {
    ensureUploadDir();
    cb(null, UPLOAD_DIR);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '';
    const uniqueName = `${Date.now()}-${crypto.randomUUID()}${safeExt}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB per file
    files: 5,
  },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new Error(`Unsupported file type (${ext || 'unknown'}). Allowed: images, PDF, Office docs, CSV, TXT, ZIP.`));
    }
    return cb(null, true);
  },
});

function handleTaskFilesUpload(fieldName = 'files', maxCount = 5) {
  const middleware = upload.array(fieldName, maxCount);
  return (req, res, next) => {
    // Allow normal JSON requests to pass through untouched
    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
      return next();
    }
    middleware(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message || 'File upload failed.',
        });
      }
      return next();
    });
  };
}

function mapUploadedFiles(files, user, note = '') {
  if (!Array.isArray(files) || files.length === 0) return [];
  return files.map((f) => ({
    fileId: crypto.randomUUID(),
    originalName: f.originalname || f.filename,
    storedName: f.filename,
    mimeType: f.mimetype || 'application/octet-stream',
    size: f.size || 0,
    note: String(note || '').trim(),
    uploadedById: user?.id || null,
    uploadedByRole: user?.role === 'super_admin' ? 'super_admin' : 'employee',
    uploadedByName: user?.name || '',
    uploadedAt: new Date(),
  }));
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);

const attendancePhotoStorage = multer.diskStorage({
  destination(req, file, cb) {
    ensureUploadDir(ATTENDANCE_UPLOAD_DIR);
    cb(null, ATTENDANCE_UPLOAD_DIR);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = IMAGE_EXTENSIONS.has(ext) ? ext : '.jpg';
    cb(null, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
  },
});

const attendancePhotoUpload = multer({
  storage: attendancePhotoStorage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext) && !(file.mimetype || '').startsWith('image/')) {
      return cb(new Error('Only image files (JPG, PNG, WEBP) are allowed for punch-in photo proof.'));
    }
    return cb(null, true);
  },
});

function handleAttendancePhotoUpload(fieldName = 'photo') {
  const middleware = attendancePhotoUpload.single(fieldName);
  return (req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
      return next();
    }
    middleware(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message || 'Photo upload failed.',
        });
      }
      return next();
    });
  };
}

module.exports = {
  UPLOAD_DIR,
  ATTENDANCE_UPLOAD_DIR,
  ensureUploadDir,
  handleTaskFilesUpload,
  handleAttendancePhotoUpload,
  mapUploadedFiles,
};
