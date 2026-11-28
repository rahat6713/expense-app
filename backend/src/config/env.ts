import 'dotenv/config';
export const env = {
  port: Number(process.env.PORT || 5000), nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017',
  database: process.env.MONGODB_DATABASE || 'worker_expense_management',
  gridfsBucket: process.env.GRIDFS_BUCKET_NAME || 'media',
  accessSecret: process.env.JWT_ACCESS_SECRET || 'development-access-secret-change-me',
  refreshSecret: process.env.JWT_REFRESH_SECRET || 'development-refresh-secret-change-me',
  accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m', refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
  currency: process.env.DEFAULT_CURRENCY || 'AED', timezone: process.env.APP_TIMEZONE || 'Asia/Dubai'
};