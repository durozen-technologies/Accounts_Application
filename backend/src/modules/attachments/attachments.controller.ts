
import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { AttachmentsService } from './attachments.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('attachments')
export class AttachmentsController {
  constructor(
    private readonly attachmentsService: AttachmentsService,
  ) {}

  @Post(':entityType/:entityId')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @UploadedFile() file: any,
    @CurrentUser() user: any,
  ) {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    return this.attachmentsService.upload(
      entityType,
      entityId,
      file,
      user.id,
    );
  }

  @Get('file/:attachmentId')
  async download(
    @Param('attachmentId') attachmentId: string,
  ): Promise<StreamableFile> {
    const { attachment, buffer } =
      await this.attachmentsService.getFileForDownload(attachmentId);

    return new StreamableFile(buffer, {
      type: attachment.mime_type,
      disposition: `attachment; filename="${encodeURIComponent(attachment.file_name)}"`,
    });
  }

  @Get('download/:id')
  async downloadLegacy(@Param('id') id: string): Promise<StreamableFile> {
    return this.download(id);
  }

  @Get(':entityType/:entityId')
  findForEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ) {
    return this.attachmentsService.findForEntity(entityType, entityId);
  }

  @Delete(':attachmentId')
  remove(
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: any,
  ) {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    return this.attachmentsService.remove(attachmentId, user.id);
  }
}
