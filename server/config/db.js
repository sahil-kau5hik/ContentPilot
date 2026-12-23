import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDB() {
  mongoose.set('strictQuery', true);
  // Fail within 10 seconds (instead of 30) when the database is unreachable, so a bad MONGODB_URI shows up quickly.
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10_000 });
  console.log('MongoDB connected');
}
