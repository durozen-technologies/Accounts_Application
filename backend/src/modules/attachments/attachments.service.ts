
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
import {
  Expense,
  ExpenseVoucherType,
} from '../expenses/entities/expense.entity';
import { CompanySettings } from '../company/entities/company-settings.entity';
import { DEFAULT_PDF_FOOTER_TEXT } from '../company/company.constants';
import { CompanyPdfFooter } from '../company/company-pdf-footer';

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
    @InjectRepository(Expense)
    private readonly expenseRepository: Repository<Expense>,

    @InjectRepository(CompanySettings)
    private readonly companySettingsRepository: Repository<CompanySettings>,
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

  async removeCompanyLogoAttachment(
    attachmentId: string,
    companySettingsId: string,
  ): Promise<void> {
    const attachment = await this.attachmentRepository.findOne({
      where: {
        id: attachmentId,
        entity_type: 'company-logo',
        entity_id: companySettingsId,
      },
    });
    if (!attachment) return;

    try {
      await unlink(attachment.file_path);
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        throw error;
      }
    }

    await this.attachmentRepository.delete(attachment.id);
  }

  async removeVoucherProofsAfterExpenseDeletion(expenseId: string): Promise<void> {
    const expense = await this.expenseRepository.findOne({
      where: { id: expenseId },
      select: ['id'],
    });
    if (expense) {
      throw new BadRequestException(
        'Voucher proofs can only be removed after the expense has been deleted',
      );
    }

    const attachments = await this.attachmentRepository.find({
      where: {
        entity_type: 'expense-voucher',
        entity_id: expenseId,
      },
      select: ['id', 'file_path'],
    });
    if (attachments.length === 0) return;

    await Promise.all(
      attachments.map(async (attachment) => {
        try {
          await unlink(attachment.file_path);
        } catch (error: unknown) {
          if (
            typeof error !== 'object' ||
            error === null ||
            !('code' in error) ||
            error.code !== 'ENOENT'
          ) {
            throw error;
          }
        }
      }),
    );
    await this.attachmentRepository.delete(
      attachments.map((attachment) => attachment.id),
    );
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

  async getFileForDownload(id: string) {
    const file = await this.getFile(id);
    if (file.attachment.mime_type !== 'application/pdf') return file;

    const settings = await this.companySettingsRepository.find({ take: 1 });
    const footerText =
      settings[0]?.pdf_footer_text ?? DEFAULT_PDF_FOOTER_TEXT;
    return {
      ...file,
      buffer: await CompanyPdfFooter.appendToExistingPdf(
        file.buffer,
        footerText,
      ),
    };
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

    if (attachment.entity_type === 'expense-voucher') {
      const expense = await this.expenseRepository.findOne({
        where: { id: attachment.entity_id },
        select: ['id', 'voucher_type'],
      });

      if (expense?.voucher_type === ExpenseVoucherType.VOUCHER) {
        throw new BadRequestException(
          'Saved voucher proofs cannot be removed',
        );
      }
    }

    await this.attachmentRepository.delete(id);
    await unlink(attachment.file_path).catch(() => undefined);

    return { message: 'Attachment deleted successfully' };
  }
}
