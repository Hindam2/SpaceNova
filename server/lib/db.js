import mongoose from 'mongoose';
import { prepareAuditLog } from './audit.js';

/**
 * Singleton: Mongoose keeps one connection for the whole process; every model uses it. Connect,
 * then wait until every index exists, so a unique rule holds from the first request.
 */
export async function connectDb(url) {
  await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await prepareAuditLog();
}
