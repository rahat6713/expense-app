import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import 'dotenv/config';
import {User} from '../src/models/core';

async function main() {
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  const employeeId = process.env.INITIAL_ADMIN_EMPLOYEE_ID?.trim().toUpperCase();
  const name = process.env.INITIAL_ADMIN_NAME?.trim();
  if (!employeeId || !name || !password || password.length < 12 || Buffer.byteLength(password) > 72 ||
      password === 'ChangeMe123!') {
    throw new Error('Set an initial Admin employee ID, name and a strong password of at least 12 characters.');
  }
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', {
    dbName: process.env.MONGODB_DATABASE || 'worker_expense_management',
  });
  try {
    await User.init();
    const existing = await User.findOne({employeeId});
    if (existing) {
      if (existing.role !== 'ADMIN') throw new Error('The employee ID belongs to another account.');
      console.log('Admin already exists');
      return;
    }
    await User.create({employeeId, name, passwordHash: await bcrypt.hash(password, 12),
      role: 'ADMIN', active: true, mustChangePassword: true});
    console.log('Initial Admin created:', employeeId);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
