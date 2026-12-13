require("dotenv").config();


const express = require("express");
const cors = require("cors");
const path = require("path");

const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const notesRoutes = require("./routes/notesRoutes");
const purchaseRoutes = require("./routes/purchaseRoutes");
const adminRoutes = require("./routes/adminRoutes");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('Set a strong JWT_SECRET');
const app = express();

// Connect database
connectDB();

// Middleware
const origins = (process.env.FRONTEND_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
if (!origins.length) throw new Error('Set FRONTEND_ORIGINS');
app.use(cors({ origin:origins, allowedHeaders:['Authorization','Content-Type'] }));
app.use(express.json());

// Static folder
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/notes", notesRoutes);
app.use("/api/purchase", purchaseRoutes);
app.use("/api/admin", adminRoutes);

// Only serve the staging UI locally on explicit opt-in.
if (process.env.NODE_ENV === 'development' && process.env.LOCAL_NOTES_UI === '1') {
  app.use(express.static(path.join(__dirname, '../nerdy-notes-frontend')));
}

// Test route
app.get("/", (req, res) => {
  res.send("Nerdy Notes API Running");
});

app.get("/test", (req, res) => {
  res.send("Server working");
});

// Port
const PORT = process.env.PORT || 5000;

app.listen(PORT, process.env.LOCAL_NOTES_UI === '1' ? '127.0.0.1' : undefined, () => {
  console.log(`Server running on port ${PORT}`);
});