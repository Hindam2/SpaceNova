import { randomUUID } from 'node:crypto';
import { analyseVehicle } from '../../../src/engine/vehicle.js';
import { slug } from '../../../src/lib/random.js';
import { resolveStack } from '../../../src/mock/vehicles.js';
import { ApiError } from '../../lib/errors.js';
import { onUserDeleted } from '../../lib/events.js';
import { VehicleDesign } from './schema.js';

const notFound = () => new ApiError('Design not found.', { status: 404, code: 'not_found' });
const toDesign = ({ _id, ownerId, ...design }) => ({ id: _id, ...design });

/** The Engineer's designs, last changed first, each with the totals of its staging analysis. */
export async function listDesigns(userId) {
  const designs = await VehicleDesign.find({ ownerId: userId }).sort({ updatedAt: -1 }).lean();
  return designs.map(({ _id, name, notes, stack, createdAt, updatedAt }) => {
    const analysis = analyseVehicle(resolveStack(stack));
    return {
      id: _id,
      name,
      notes,
      partCount: stack.length,
      stageCount: analysis.stages.length,
      totalDeltaVMs: analysis.totalDeltaVMs,
      grossMassKg: analysis.grossMassKg,
      payloadMassKg: analysis.payloadMassKg,
      liftoffTwr: analysis.liftoffTwr,
      best: analysis.best,
      flyable: analysis.flyable,
      hasErrors: analysis.findings.some(({ level }) => level === 'error'),
      createdAt,
      updatedAt,
    };
  });
}

/** Another Engineer's design is not found, as if it did not exist. */
export async function getDesign(userId, id) {
  const design = await VehicleDesign.findOne({ _id: id, ownerId: userId }).lean();
  if (!design) throw notFound();
  const parts = resolveStack(design.stack);
  return { design: toDesign(design), parts, analysis: analyseVehicle(parts) };
}

export async function createDesign(userId, input) {
  const now = new Date();
  const design = await VehicleDesign.create({
    _id: `${slug(input.name) || 'design'}-${randomUUID().slice(0, 8)}`,
    ownerId: userId,
    ...input,
    createdAt: now,
    updatedAt: now,
  });
  return toDesign(design.toObject());
}

export async function updateDesign(userId, id, input) {
  const design = await VehicleDesign.findOneAndUpdate(
    { _id: id, ownerId: userId },
    { $set: { ...input, updatedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!design) throw notFound();
  return toDesign(design);
}

export async function removeDesign(userId, id) {
  const { deletedCount } = await VehicleDesign.deleteOne({ _id: id, ownerId: userId });
  if (!deletedCount) throw notFound();
  return { removed: true };
}

onUserDeleted(async (userId) => {
  await VehicleDesign.deleteMany({ ownerId: userId });
});
