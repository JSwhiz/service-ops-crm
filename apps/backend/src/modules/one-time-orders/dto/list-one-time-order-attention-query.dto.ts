import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

import { ListOneTimeOrdersQueryDto } from './list-one-time-orders-query.dto';

export class ListOneTimeOrderAttentionQueryDto extends ListOneTimeOrdersQueryDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  overdue?: boolean;
}
