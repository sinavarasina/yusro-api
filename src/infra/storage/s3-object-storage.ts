import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { dependencyUnavailable, notFound } from '../../domain/errors.js';
import type { ObjectStorage } from '../../domain/ports.js';

type S3ClientOptions = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly clientFacingS3: S3Client;

  constructor(
    private readonly options: S3ClientOptions & {
      publicBaseUrl: string;
      clientBaseUrl: string;
    },
  ) {
    this.client = createClient(options, options.endpoint);
    this.clientFacingS3 = createClient(options, options.clientBaseUrl);
  }

  async createUploadUrl(input: {
    bucket: string;
    objectKey: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }) {
    try {
      const command = new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.objectKey,
        ContentType: input.mimeType,
      });
      const url = await getSignedUrl(this.clientFacingS3, command, {
        expiresIn: input.expiresInSeconds,
      });
      return {
        url,
        headers: {
          'content-type': input.mimeType,
        },
        expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
      };
    } catch (error) {
      throw dependencyUnavailable('Could not create an object upload URL.', error);
    }
  }

  async createDownloadUrl(input: {
    bucket: string;
    objectKey: string;
    expiresInSeconds: number;
  }) {
    try {
      const url = await getSignedUrl(
        this.clientFacingS3,
        new GetObjectCommand({
          Bucket: input.bucket,
          Key: input.objectKey,
        }),
        { expiresIn: input.expiresInSeconds },
      );
      return {
        url,
        expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
      };
    } catch (error) {
      throw dependencyUnavailable('Could not create an object download URL.', error);
    }
  }

  async headObject(bucket: string, objectKey: string) {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: objectKey }),
      );
      return {
        sizeBytes: result.ContentLength ?? 0,
        mimeType: result.ContentType ?? null,
        etag: result.ETag?.replaceAll('"', '') ?? null,
      };
    } catch (error) {
      if (isNotFoundError(error)) throw notFound('Uploaded object was not found.');
      throw dependencyUnavailable('Could not inspect the uploaded object.', error);
    }
  }

  async deleteObject(bucket: string, objectKey: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
    } catch (error) {
      throw dependencyUnavailable('Could not delete the object.', error);
    }
  }

  publicUrl(bucket: string, objectKey: string): string {
    const encodedPath = objectKey
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    return `${this.options.publicBaseUrl}/${encodeURIComponent(bucket)}/${encodedPath}`;
  }
}

function createClient(options: S3ClientOptions, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: options.region,
    forcePathStyle: options.forcePathStyle,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
  });
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return candidate.name === 'NotFound' || candidate.$metadata?.httpStatusCode === 404;
}
