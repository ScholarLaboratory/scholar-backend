import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { CreateCompetitionDto } from './dto/create-competition.dto';

@Injectable()
export class CompetitionsService {
  constructor(private readonly prisma: PrismaService) {}

  async listDiscoverable(userId: string) {
    return this.prisma.competition.findMany({
      where: {
        OR: [
          { status: { in: ['OPEN', 'CLOSED'] } },
          { facilitatorId: userId },
        ],
      },
      select: {
        id: true, title: true, status: true, questionCount: true,
        division:true, durationSeconds: true, scheduledAt: true, startsAt: true,
        facilitator: { select: { fullName: true, username: true } },
        topic: { select: { name: true, subject: { select: { name: true } } } },
        _count: { select: { participants: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  async create(facilitatorId: string, dto: CreateCompetitionDto) {
    const organizer = await this.prisma.user.findUnique({ where: { id: facilitatorId }, select: { role: true } });
    if (!organizer || !['FACILITATOR', 'ADMIN'].includes(organizer.role)) {
      throw new ForbiddenException('Only approved facilitators or administrators can create competitions.');
    }
    const [topic, count] = await Promise.all([
      this.prisma.topic.findUnique({ where: { id: dto.topicId }, select: { id: true } }),
      this.prisma.question.count({ where: { topicId: dto.topicId, difficulty:dto.difficulty ?? undefined,setId:dto.setId ?? undefined, status: 'PUBLISHED' } }),
    ]);
    if (!topic) throw new NotFoundException('Topic not found.');
    if (count < (dto.questionCount ?? 10)) throw new BadRequestException('Not enough published questions.');
    if (dto.scheduledAt && new Date(dto.scheduledAt).getTime() <= Date.now()) {
      throw new BadRequestException('Scheduled time must be in the future.');
    }
    return this.prisma.competition.create({
      data: {
        title: dto.title, division:dto.division ?? "OPEN", difficulty:dto.difficulty ?? undefined,setId:dto.setId,
        facilitatorId,
        topicId: dto.topicId,
        questionCount: dto.questionCount ?? 10,
        durationSeconds: dto.durationSeconds ?? 300,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
      },
      select: { id: true, title: true, status: true, questionCount: true, durationSeconds: true, scheduledAt: true },
    });
  }

  async get(userId: string, id: string) {
    const competition = await this.prisma.competition.findUnique({
      where: { id },
      include: {
        participants: { select: { userId: true, joinedAt: true } },
      },
    });
    if (!competition) throw new NotFoundException('Competition not found.');
    if (competition.status === 'DRAFT' && competition.facilitatorId !== userId) {
      throw new ForbiddenException('This competition is not open yet.');
    }
    return {...competition,serverNow:new Date()};
  }

  async open(userId: string, id: string) {
    const competition = await this.prisma.competition.findUnique({ where: { id }, select: { facilitatorId: true } });
    if (!competition) throw new NotFoundException('Competition not found.');
    if (competition.facilitatorId !== userId) throw new ForbiddenException('Only the facilitator can open registration.');
    const updated = await this.prisma.competition.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'OPEN' } });
    if (updated.count !== 1) throw new ConflictException('Competition is not a draft.');
    return { id, status: 'OPEN' };
  }

  async join(userId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      // Serialize registration with closing and starting this competition.
      await tx.$queryRaw`SELECT id FROM "Competition" WHERE id = ${id}::text FOR UPDATE`;
      const competition = await tx.competition.findUnique({ where: { id }, select: { status: true,division:true } });
      if (!competition) throw new NotFoundException('Competition not found.');
      if (competition.status !== 'OPEN') throw new ConflictException('Registration is closed.');
      const participant = await tx.competitionParticipant.findUnique({
        where: { competitionId_userId: { competitionId: id, userId } },
      });
      if (participant) throw new ConflictException('Already registered.');
      let team:string|null=null;
      if (competition.division && competition.division!=='OPEN') {
        const profile=await tx.user.findUniqueOrThrow({where:{id:userId},select:{school:true,level:true}});
        const school=profile.school?.trim().toUpperCase();
        const level=profile.level?.trim().toUpperCase();
        if (!school || (competition.division==='CLASS' && !level))
          throw new BadRequestException('Add your school and class in your profile before joining.');
        team=competition.division==='CLASS' ? school+' · '+level : school;
      }
      await tx.competitionParticipant.create({ data: { competitionId: id, userId,team } });
      return { competitionId: id, userId, joined: true };
    });
  }

  async start(userId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      // Lock the event before reading its roster; join/close use the same lock.
      await tx.$queryRaw`SELECT id FROM "Competition" WHERE id = ${id}::text FOR UPDATE`;
      const competition = await tx.competition.findUnique({
        where: { id },
        include: { participants: { select: { userId: true, team:true, quizSessionId: true } } },
      });
      if (!competition) throw new NotFoundException('Competition not found.');
      if (competition.facilitatorId !== userId) throw new ForbiddenException('Only the facilitator can start.');
      if (competition.status !== 'CLOSED' || competition.startsAt) {
        throw new ConflictException('Close registration before starting, and start only once.');
      }
      if (competition.scheduledAt && competition.scheduledAt.getTime() > Date.now()) {
        throw new ConflictException('The scheduled start time has not arrived.');
      }
      if (competition.participants.length < 2) {
        throw new BadRequestException('At least two participants are required.');
      }

      if (competition.division && competition.division!=='OPEN' && new Set(competition.participants.map(p=>p.team)).size<2)
        throw new BadRequestException('Two different teams are needed. Reopen registration to add teams.');
      const questions = await tx.question.findMany({
        where: { topicId: competition.topicId, difficulty:competition.difficulty ?? undefined,setId:competition.setId ?? undefined, status: 'PUBLISHED' },
        select: { id: true },
      });
      if (questions.length < competition.questionCount) {
        throw new BadRequestException('Not enough published questions remain.');
      }
      const shuffled = [...questions];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const selected = shuffled.slice(0, competition.questionCount);
      for (const participant of competition.participants) {
        const quiz = await tx.quizSession.create({
          data: {
            userId: participant.userId,
            total: selected.length,
            questions: {
              create: selected.map((question, position) => ({ questionId: question.id, position })),
            },
          },
          select: { id: true },
        });
        await tx.competitionParticipant.update({
          where: { competitionId_userId: { competitionId: id, userId: participant.userId } },
          data: { quizSessionId: quiz.id },
        });
      }
      const startsAt=new Date(Date.now()+5000);
      const locked = await tx.competition.updateMany({
        where: { id, status: 'CLOSED', startsAt: null },
        data: { startsAt, endsAt: new Date(startsAt.getTime() + competition.durationSeconds * 1000) },
      });
      if (locked.count !== 1) throw new ConflictException('Competition already started.');

      const started = await tx.competition.findUniqueOrThrow({
        where: { id },
        select: { startsAt: true, endsAt: true },
      });
      return { id, status: 'STARTED', participantCount: competition.participants.length, ...started };
    });
  }


  async settleExpired(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const event = await tx.competition.findUnique({
        where: { id },
        include: { participants: { select: { quizSessionId: true } } },
      });
      if (!event?.endsAt || event.endsAt.getTime() > Date.now()) return;
      for (const participant of [...event.participants].sort((a, b) => (a.quizSessionId ?? '').localeCompare(b.quizSessionId ?? ''))) {
        if (!participant.quizSessionId) continue;
        // Use the same row lock as answer submission and manual completion.
        await tx.$queryRaw`SELECT id FROM "QuizSession" WHERE id = ${participant.quizSessionId}::text FOR UPDATE`;
        const session = await tx.quizSession.findUnique({
          where: { id: participant.quizSessionId },
          select: { status: true },
        });
        if (!session || session.status === 'COMPLETED') continue;
        const answers = await tx.quizAnswer.findMany({
          where: { sessionId: participant.quizSessionId },
          select: { isCorrect: true },
        });
        const score = answers.filter((answer) => answer.isCorrect).length;
        await tx.quizSession.updateMany({
          where: { id: participant.quizSessionId, status: 'IN_PROGRESS' },
          data: { status: 'COMPLETED', score, xpEarned: score * 10, completedAt: event.endsAt },
        });
      }
    });
  }

  async leaderboard(userId: string, id: string) {
    const access = await this.prisma.competition.findUnique({
      where: { id }, select: { status: true, facilitatorId: true },
    });
    if (!access) throw new NotFoundException('Competition not found.');
    if (access.status === 'DRAFT' && access.facilitatorId !== userId) {
      throw new ForbiddenException('Competition is not open yet.');
    }
    await this.settleExpired(id);
    const event = await this.prisma.competition.findUniqueOrThrow({
      where: { id },
      include: { participants: {
        orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
        select: {
        team:true, user: { select: { id: true, username: true } },
        quizSession: { select: { status: true, score: true, total: true, completedAt: true } },
      } } },
    });
    const expired = !!event.endsAt && event.endsAt.getTime() <= Date.now();
    const players = event.participants;
    const finished = players.filter(p => p.quizSession?.status === 'COMPLETED').length;
    const complete = expired || (!!event.startsAt && finished > 0 && finished === players.length);
    // Alternate by join order so the same roster can be reconstructed after kickoff.
    const grouped=event.division && event.division!=='OPEN';
    const names=grouped ? [...new Set(players.map(p=>p.team!))] : players.length>=4 ? ['Comets','Orbits'] : [];
    const teams = event.startsAt
      ? names.map((name, side) => {
          const members = players.filter((p, i) => grouped ? p.team===name : i % 2 === side);
          const correct = members.reduce((sum, p) => sum + (p.quizSession?.score ?? 0), 0);
          return {
            name, size: members.length, mine: members.some(p => p.user.id === userId),
            accuracy: complete ? correct / (members.length * event.questionCount) : null,
          };
        })
      : [];
    const progress = {
      competitionId: id, finished, teams,
      submitted: players.some(p => p.user.id === userId && p.quizSession?.status === 'COMPLETED'),
    };
    if (!complete) {
      return { ...progress, status: event.startsAt ? 'IN_PROGRESS' : 'NOT_STARTED', rankings: [] };
    }
    const ranked = event.participants.map((entry) => ({
      user: entry.user, score: entry.quizSession?.score ?? 0,
      total: entry.quizSession?.total ?? event.questionCount,
      completedAt: entry.quizSession?.completedAt ?? null,
    })).sort((a, b) => b.score - a.score || a.user.id.localeCompare(b.user.id));
    let rank = 0;
    return {
      ...progress, status: 'COMPLETED',
      rankings: ranked.map((entry, index) => {
        if (ranked[index - 1]?.score !== entry.score) rank = index + 1;
        return { rank, ...entry };
      }),
      winnerIds: ranked.filter((entry) => entry.score === ranked[0]?.score).map((entry) => entry.user.id),
    };
  }

  async myQuiz(userId: string, id: string) {
    const competition = await this.prisma.competition.findUnique({
      where: { id }, select: { startsAt: true, endsAt: true },
    });
    if (!competition) throw new NotFoundException('Competition not found.');
    const participant = await this.prisma.competitionParticipant.findUnique({
      where: { competitionId_userId: { competitionId: id, userId } },
      select: { quizSessionId: true },
    });
    if (!participant) throw new ForbiddenException('Not registered for this competition.');
    return { quizSessionId: participant.quizSessionId, startsAt: competition.startsAt, endsAt: competition.endsAt };
  }

  async close(userId: string, id: string) {
    const competition = await this.prisma.competition.findUnique({ where: { id }, select: { facilitatorId: true } });
    if (!competition) throw new NotFoundException('Competition not found.');
    if (competition.facilitatorId !== userId) throw new ForbiddenException('Only the facilitator can close registration.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Competition" WHERE id = ${id}::text FOR UPDATE`;
      const event=await tx.competition.findUniqueOrThrow({where:{id},include:{participants:{select:{team:true}}}});
      if(event.participants.length<2 || (event.division!=='OPEN' && new Set(event.participants.map(p=>p.team)).size<2))
        throw new BadRequestException('Register at least two players and, for tournaments, two distinct teams before closing.');
      return tx.competition.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CLOSED' } });
    });
    if (updated.count !== 1) throw new ConflictException('Competition registration is not open.');
    return { id, status: 'CLOSED' };
  }
}
