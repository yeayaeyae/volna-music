import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';

export const s3 = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
  // MinIO адресует бакеты через путь, а не поддомен
  forcePathStyle: true,
});

export async function checkStorage(): Promise<boolean> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET_AUDIO }));
    return true;
  } catch {
    return false;
  }
}
