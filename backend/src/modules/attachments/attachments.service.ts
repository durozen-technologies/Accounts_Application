
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { Attachment } from './entities/attachment.entity';

@Injectable()
export class AttachmentsService {
  private readonly storageDirectory = join(
    process.cwd(),
    'uploads',
    'attachments',
  );

  private readonly allowedMimeTypes = new Set([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'text/plain',
    'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ]);

  constructor(
    @InjectRepository(Attachment)
    private readonly attachmentRepository: Repository<Attachment>,
  ) {}

  async upload(
    entityType: string,
    entityId: string,
    file: any,
    userId: string,
  ) {
    if (!file?.buffer || !file.originalname || !file.mimetype) {
      throw new BadRequestException('A file is required');
    }

    if (!this.allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Unsupported attachment file type');
    }

    if (!entityType?.trim() || !entityId?.trim()) {
      throw new BadRequestException('Entity type and entity ID are required');
    }

    await mkdir(this.storageDirectory, { recursive: true });

    const extension = extname(file.originalname).slice(0, 16);
    const storedName = `${randomUUID()}${extension}`;
    const absolutePath = join(this.storageDirectory, storedName);

    await writeFile(absolutePath, file.buffer, { flag: 'wx' });

    try {
      const attachment = this.attachmentRepository.create({
        entity_type: entityType.trim().toLowerCase(),
        entity_id: entityId,
        file_name: file.originalname
          .replace(/[\/\\\0]/g, '')
          .slice(0, 255),
        file_path: absolutePath,
        file_size: file.size,
        mime_type: file.mimetype,
        uploaded_by_id: userId,
      });

      return await this.attachmentRepository.save(attachment);
    } catch (error) {
      await unlink(absolutePath).catch(() => undefined);
      throw error;
    }
  }

  async findForEntity(entityType: string, entityId: string) {
    return this.attachmentRepository.find({
      where: {
        entity_type: entityType.trim().toLowerCase(),
        entity_id: entityId,
      },
      order: { created_at: 'DESC' },
      select: [
        'id',
        'entity_type',
        'entity_id',
        'file_name',
        'file_size',
        'mime_type',
        'uploaded_by_id',
        'created_at',
      ],
    });
  }

  async getFile(id: string) {
    const attachment = await this.attachmentRepository.findOne({
      where: { id },
    });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    try {
      const buffer = await readFile(attachment.file_path);
      return { attachment, buffer };
    } catch {
      throw new NotFoundException('Attachment file is missing from storage');
    }
  }

  async remove(id: string, userId: string) {
    const attachment = await this.attachmentRepository.findOne({
      where: { id },
    });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    if (attachment.uploaded_by_id !== userId) {
      throw new BadRequestException(
        'Only the user who uploaded this attachment can delete it',
      );
    }

    await this.attachmentRepository.delete(id);
    await unlink(attachment.file_path).catch(() => undefined);

    return { message: 'Attachment deleted successfully' };
  }
}
