require("dotenv").config();


const express = require("express");
const cors = require("cors");
const path = require("path");

if (process.env.NN_ENV==='isolated' || /-staging\./.test(process.env.PDF_GATEWAY||'')) {
  throw Error('Use the isolated staging entry point for temporary storage');
}
const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const notesRoutes = require("./routes/notesRoutes");
const purchaseRoutes = require("./routes/purchaseRoutes");
const adminRoutes = require("./routes/adminRoutes");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('Set a strong JWT_SECRET');
const app = express();

// Connect database
const connected=connectDB();

// Middleware
const origins = (process.env.FRONTEND_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
if (!origins.length) throw new Error('Set FRONTEND_ORIGINS');
app.use(cors({ origin:origins, allowedHeaders:['Authorization','Content-Type'] }));
app.use(express.json());
app.use((req,res,next)=>{
  if(process.env.NN_READ_ONLY==='1' && !['GET','HEAD','OPTIONS'].includes(req.method) && req.path!=='/api/auth/login')
    return res.status(503).set('Retry-After','120').json({message:'Maintenance in progress'});
  next();
});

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

async function start(){
await connected;
if(process.env.NN_VERIFY_RELEASE==='1')await require('./storage/release').verify();
app.listen(PORT, process.env.LOCAL_NOTES_UI === '1' ? '127.0.0.1' : undefined, () => {
  console.log(`Server running on port ${PORT}`);
});
}
start().catch(e=>{const known=['Source mapping drift','Storage reconciliation required','Cannot read storage usage','Inventory drift','Integrity failed','Delivery failed','fetch failed','Unverified note'];console.error('Release preflight failed',known.includes(e.message)?e.message:'Check inventory and gateway');process.exit(1)});
