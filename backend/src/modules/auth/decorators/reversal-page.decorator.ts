import { SetMetadata } from '@nestjs/common';
import { ReversalPage } from '../../../shared/enums/reversal-page.enum';

export const REVERSAL_PAGE_KEY = 'reversal_page';

export const RequireReversalPage = (page: ReversalPage) =>
  SetMetadata(REVERSAL_PAGE_KEY, page);