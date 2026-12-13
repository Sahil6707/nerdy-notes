const multer = require("multer");

const storage = multer.memoryStorage();

const upload = multer({ storage, limits:{fileSize:require('../storage/r2').maxBytes, files:1} });

module.exports = upload;