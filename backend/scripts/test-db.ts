import mongoose from 'mongoose';
import 'dotenv/config';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI!, {
    dbName: process.env.MONGODB_DATABASE || 'worker_expense_management',
    serverSelectionTimeoutMS: 15000,
  });
  const db = mongoose.connection.db!;
  await db.command({ ping: 1 });
  const collections = await db.listCollections().toArray();
  console.log(JSON.stringify({ connected: true, database: db.databaseName, collections: collections.map(c => c.name) }, null, 2));
  await mongoose.disconnect();
}
main().catch(error => { console.error(error); process.exit(1); });
