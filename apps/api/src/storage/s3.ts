import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';

export interface S3ClientSettings {
  endpoint: string;
  region: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
}

/**
 * Клиент S3-совместимого хранилища (MinIO, Supabase Storage). Контрольные суммы - только когда
 * их требует операция: новые версии SDK по умолчанию добавляют CRC32 к каждому запросу и ответу,
 * и не-AWS хранилища это не всегда принимают.
 */
export function createS3Client(settings: S3ClientSettings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    credentials: { accessKeyId: settings.accessKey, secretAccessKey: settings.secretKey },
    forcePathStyle: settings.forcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export const s3Settings: S3ClientSettings = {
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKey: env.S3_ACCESS_KEY,
  secretKey: env.S3_SECRET_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
};

export const s3 = createS3Client(s3Settings);

export async function checkStorage(): Promise<boolean> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET_AUDIO }));
    return true;
  } catch {
    return false;
  }
}
