import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { describe, expect, it } from 'vitest';
import { createS3Client } from '../src/storage/s3.js';

const supabase = {
  endpoint: 'https://abcdefgh.supabase.co/storage/v1/s3',
  region: 'eu-central-1',
  accessKey: 'AKEY',
  secretKey: 'SKEY',
  forcePathStyle: true,
};

describe('S3-клиент для Supabase Storage', () => {
  it('presigned URL: путь /storage/v1/s3/<bucket>/<key>, регион и срок в подписи', async () => {
    const client = createS3Client(supabase);
    const url = new URL(
      await getSignedUrl(client, new GetObjectCommand({ Bucket: 'audio', Key: 'demo/t1.mp3' }), {
        expiresIn: 600,
      }),
    );
    expect(url.origin).toBe('https://abcdefgh.supabase.co');
    expect(url.pathname).toBe('/storage/v1/s3/audio/demo/t1.mp3');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Credential')).toContain('/eu-central-1/s3/');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('контрольные суммы - только когда обязательны (не-AWS хранилища их не принимают)', async () => {
    const client = createS3Client(supabase);
    expect(await client.config.requestChecksumCalculation()).toBe('WHEN_REQUIRED');
    expect(await client.config.responseChecksumValidation()).toBe('WHEN_REQUIRED');
  });
});
