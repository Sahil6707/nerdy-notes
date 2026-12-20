const mongoose = require("mongoose");

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});

    console.log("MongoDB Connected Successfully");
  } catch (error) {
    console.error("MongoDB connection error");
    process.exit(1);
  }
};

module.exports = connectDB;