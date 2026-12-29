import { Difficulty } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { IsIn } from 'class-validator';
import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateCompetitionDto {
  @IsOptional() @IsEnum(Difficulty) difficulty?:Difficulty;
  @IsOptional() @IsIn(['OPEN','CLASS','SCHOOL']) division?:string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  title!: string;

  @IsOptional() @IsUUID() setId?:string;

  @IsUUID()
  topicId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  questionCount?: number;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(7200)
  durationSeconds?: number;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string;
}
