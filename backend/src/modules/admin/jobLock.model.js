import mongoose from 'mongoose';

/**
 * Distributed atomic lease lock for background cron jobs (P1-7).
 * Prevents duplicate job execution when running multiple backend instances.
 */
const jobLockSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 100,
    },
    lockedBy: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    lockedUntil: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

export const JobLock = mongoose.models.JobLock || mongoose.model('JobLock', jobLockSchema);
export default JobLock;
