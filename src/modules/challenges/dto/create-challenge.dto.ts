import { Difficulty } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreateChallengeDto {
  @IsOptional() @IsEnum(Difficulty) difficulty?:Difficulty;
  @IsOptional() @IsUUID() setId?:string;

  @IsUUID()
  opponentId!: string;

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
}
