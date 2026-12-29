import { Draft, generate } from './ai';
import { Difficulty } from '@prisma/client';
import { IsEnum } from 'class-validator';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

type Viewer = { user: { id: string } };
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
class Card {
  @Transform(trim) @IsString() @Length(5, 350) prompt!: string;
  @Transform(trim) @IsString() @Length(5, 500) explanation!: string;
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(4)
  @Length(1, 120, { each: true })
  options!: string[];
  @IsInt() @Min(0) @Max(3) correct!: number;
}
class Submission {
  @IsEnum(Difficulty) difficulty!: Difficulty;
  @IsUUID() topicId!: string;
  @Transform(trim) @IsString() @Length(8, 800) body!: string;
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => Card)
  cards!: Card[];
}
class Review {
  @IsIn(['APPROVED', 'REJECTED']) status!: 'APPROVED' | 'REJECTED';
}
class Rating {
  @IsInt() @Min(1) @Max(5) stars!: number;
}

@Controller('club')
@UseGuards(JwtAuthGuard)
export class ClubController {
  constructor(private readonly db: PrismaService) {}

  private async moderator(id: string) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id },
      select: { role: true },
    });
    return user.role === 'FACILITATOR' || user.role === 'ADMIN';
  }

  private readonly lastDraft = new Map<string, number>();

  @Post('draft')
  async draft(@Req() req: Viewer, @Body() dto: Draft) {
    const id = req.user.id;
    if (!(await this.moderator(id)))
      throw new ForbiddenException(
        'Ask your facilitator to generate an AI draft.',
      );
    const topic = await this.db.topic.findUniqueOrThrow({
      where: { id: dto.topicId },
      include: { subject: true },
    });
    if (Date.now() - (this.lastDraft.get(id) ?? 0) < 30000)
      throw new BadRequestException('Wait 30 seconds between drafts.');
    this.lastDraft.set(id, Date.now());
    return generate(topic.subject.name + ' / ' + topic.name, dto);
  }

  @Get()
  async feed(@Req() req: Viewer, @Query('view') view = '') {
    const id = req.user.id;
    const canReview = await this.moderator(id);
    if (view === 'review' && !canReview) throw new ForbiddenException();
    const following = await this.db.follow.findMany({
      where: { followerId: id },
      select: { followingId: true },
    });
    const ids = following.map((f) => f.followingId);
    const entries = await this.db.studyEntry.findMany({
      where:
        view === 'review'
          ? { status: 'PENDING', authorId: { not: id } }
          : view === 'mine'
            ? { authorId: id }
            : {
                status: 'APPROVED',
                ...(view === 'following' && { authorId: { in: ids } }),
              },
      include: {
        author: { select: { username: true } },
        topic: { select: { name: true } },
      },
      orderBy: { createdAt: view === 'review' ? 'asc' : 'desc' },
      take: 60,
    });
    const scores = await this.db.studyVote.groupBy({
      by: ['entryId'],
      where: { entryId: { in: entries.map((e) => e.id) } },
      _avg: { stars: true },
      _count: true,
    });
    return {
      canReview,
      entries: entries.map(({ cards, ...entry }) => {
        const rating = scores.find((s) => s.entryId === entry.id);
        return {
          ...entry,
          following: ids.includes(entry.authorId),
          mine: entry.authorId === id,
          count: (cards as unknown[]).length,
          stars: rating?._avg.stars,
          votes: rating?._count ?? 0,
          ...(view === 'review' && { cards }),
        };
      }),
    };
  }

  @Post()
  async submit(@Req() req: Viewer, @Body() dto: Submission) {
    for (const c of dto.cards) {
      if (
        !c?.options ||
        c.options.length !== 4 ||
        new Set(c.options.map((s) => s.trim().toLowerCase()).filter(Boolean))
          .size !== 4
      )
        throw new BadRequestException('Supply four distinct answer choices.');
    }
    if (!(await this.db.topic.findUnique({ where: { id: dto.topicId } })))
      throw new BadRequestException('Choose a topic.');
    return this.db.studyEntry.create({
      data: {
        authorId: req.user.id,
        topicId: dto.topicId,
        body: dto.body,
        difficulty: dto.difficulty,
        cards: dto.cards.map((c) => ({ ...c })),
      },
      select: { id: true, status: true },
    });
  }

  @Post(':id/review')
  async review(
    @Req() req: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Review,
  ) {
    if (!(await this.moderator(req.user.id))) throw new ForbiddenException();
    return this.db.$transaction(async (tx) => {
      const updated = await tx.studyEntry.updateMany({
        where: { id, status: 'PENDING', authorId: { not: req.user.id } },
        data: dto,
      });
      if (!updated.count)
        throw new BadRequestException('Unavailable for review.');
      const entry = await tx.studyEntry.findUniqueOrThrow({
        where: { id },
        include: { topic: true },
      });
      if (dto.status === 'APPROVED') {
        for (const card of entry.cards as unknown as Card[]) {
          await tx.question.create({
            data: {
              setId: id,
              topicId: entry.topicId,
              subjectId: entry.topic.subjectId,
              source: 'EXTERNAL',
              status: 'PUBLISHED',
              academicLevel: 'SECONDARY',
              difficulty: entry.difficulty,
              questionText: card.prompt,
              explanation: card.explanation,
              options: {
                create: card.options.map((optionText, i) => ({
                  optionText,
                  isCorrect: i === card.correct,
                })),
              },
            },
          });
        }
      }
      return { status: dto.status };
    });
  }

  @Post(':id/rate')
  async rate(
    @Req() req: Viewer,
    @Param('id', ParseUUIDPipe) entryId: string,
    @Body() dto: Rating,
  ) {
    const userId = req.user.id;
    const entry = await this.db.studyEntry.findFirst({
      where: { id: entryId, status: 'APPROVED', authorId: { not: userId } },
    });
    if (!entry || !(entry.cards as unknown[]).length)
      throw new BadRequestException('Choose another student’s approved set.');
    return this.db.studyVote.upsert({
      where: { entryId_userId: { entryId, userId } },
      create: { entryId, userId, ...dto },
      update: dto,
    });
  }
}
