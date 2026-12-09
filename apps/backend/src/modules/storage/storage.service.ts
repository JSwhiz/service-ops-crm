import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly bucket: string;
  private readonly publicBaseUrl: string;
  private readonly client: S3Client;

  constructor(private readonly configService: ConfigService) {
    const endpoint = this.configService.get<string>('storage.endpoint');
    const port = this.configService.get<number>('storage.port');
    const useSsl = this.configService.get<boolean>('storage.useSsl');
    const accessKey = this.configService.get<string>('storage.accessKey');
    const secretKey = this.configService.get<string>('storage.secretKey');

    this.bucket =
      this.configService.get<string>('storage.bucket') ?? 'service-ops-files';
    this.publicBaseUrl =
      this.configService.get<string>('storage.publicBaseUrl') ??
      'http://localhost:9000';

    if (!endpoint || !accessKey || !secretKey) {
      throw new Error('Storage configuration is incomplete');
    }

    this.client = new S3Client({
      region: 'us-east-1',
      endpoint: `${useSsl ? 'https' : 'http'}://${endpoint}:${port}`,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey,
      },
      forcePathStyle: true,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  async uploadObject(params: {
    objectKey: string;
    body: Buffer;
    contentType: string;
    contentLength: number;
  }): Promise<{ bucket: string; objectKey: string }> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: params.objectKey,
        Body: params.body,
        ContentType: params.contentType,
        ContentLength: params.contentLength,
      }),
    );

    return {
      bucket: this.bucket,
      objectKey: params.objectKey,
    };
  }

  async deleteObject(objectKey: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }));
  }

  getBucketName(): string {
    return this.bucket;
  }

  async downloadObject(objectKey: string, options?: { range?: string; signal?: AbortSignal }): Promise<{
    body: Buffer;
    contentType: string;
    contentLength: number;
  }> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Range: options?.range,
      }),
      { abortSignal: options?.signal },
    );

    if (!response.Body) {
      throw new Error(`Object body is empty for key ${objectKey}`);
    }

    const body = Buffer.from(await response.Body.transformToByteArray());

    return {
      body,
      contentType: response.ContentType ?? 'application/octet-stream',
      contentLength: response.ContentLength ?? body.length,
    };
  }

  async ping(): Promise<{ bucket: string }> {
    await this.client.send(
      new HeadBucketCommand({
        Bucket: this.bucket,
      }),
    );

    return {
      bucket: this.bucket,
    };
  }

  buildObjectUrl(objectKey: string): string {
    return `${this.publicBaseUrl.replace(/\/$/, '')}/${this.bucket}/${objectKey}`;
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.client.send(
        new HeadBucketCommand({
          Bucket: this.bucket,
        }),
      );
      return;
    } catch (error: unknown) {
      if (error instanceof S3ServiceException) {
        if (error.name === 'NotFound' || error.name === 'NoSuchBucket') {
          // The bucket does not exist yet, so we can create it below.
        } else {
          this.logger.warn(
            `HeadBucket failed for ${this.bucket}, trying to create it: ${error.name}`,
          );
        }
      }
    }

    try {
      await this.client.send(
        new CreateBucketCommand({
          Bucket: this.bucket,
        }),
      );
    } catch (error: unknown) {
      if (
        error instanceof S3ServiceException &&
        error.name === 'BucketAlreadyOwnedByYou'
      ) {
        return;
      }

      throw error;
    }
  }
}
