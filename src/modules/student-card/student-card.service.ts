import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { COMMON_STATUS, USER_ROLE } from '../../common/constant/constant';
import { runInTransaction } from '../../common/database/transaction.utils';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';
import { UserType } from '../../common/enum/user-type.enum';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { Customer, StudentCard, StudentProfile, User } from '../../entities';
import { resolveStockBranch } from '../stock/stock-scope';
import {
  LinkStudentCardDto,
  StudentCardQueryDto,
} from './dto/student-card.dto';

@Injectable()
export class StudentCardService {
  constructor(
    @InjectRepository(StudentCard)
    private readonly cards: Repository<StudentCard>,
  ) {}

  async findStudents(actor: JwtPayload, query: StudentCardQueryDto) {
    const { page, size, skip } = normalizePagination(query.page, query.size);
    const branchId =
      actor.userType === UserType.ADMIN
        ? query.branchId
        : resolveStockBranch(actor, query.branchId);
    const qb = this.cards.manager
      .createQueryBuilder(Customer, 'customer')
      .leftJoin(User, 'account', 'account.id = customer.userId')
      .leftJoinAndSelect('customer.studentProfile', 'profile')
      .leftJoinAndSelect('profile.studentCards', 'card')
      .orderBy('customer.fullName', 'ASC')
      .addOrderBy('customer.id', 'ASC')
      .skip(skip)
      .take(size);
    if (branchId)
      qb.andWhere(
        'COALESCE(account.branch_id, customer.branch_id) = :branchId',
        { branchId },
      );
    if (query.keyword)
      qb.andWhere(
        `(customer.fullName ILIKE :like OR customer.phone ILIKE :like OR customer.customerCode ILIKE :like
          OR profile.fullName ILIKE :like OR profile.studentCode ILIKE :like
          OR EXISTS (SELECT 1 FROM student_cards sc
            WHERE sc.student_profile_id = profile.id
              AND (sc.card_uid = :keyword OR sc.card_number = :keyword)))`,
        { like: `%${query.keyword}%`, keyword: query.keyword },
      );

    const [customers, total] = await qb.getManyAndCount();
    return toPaginationResponse(
      customers.map((customer) => ({
        customerId: customer.id,
        customerCode: customer.customerCode,
        fullName: customer.studentProfile?.fullName || customer.fullName,
        studentCode: customer.studentProfile?.studentCode ?? null,
        phone: customer.phone ?? null,
        cards: (customer.studentProfile?.studentCards ?? []).map(toCardView),
      })),
      total,
      page,
      size,
    );
  }

  link(actor: JwtPayload, dto: LinkStudentCardDto) {
    return runInTransaction(this.cards.manager, (manager) =>
      this.linkInTransaction(manager, actor, dto),
    );
  }

  createCustomerWithCard(
    actor: JwtPayload,
    cardUid: string,
    create: (manager: EntityManager) => Promise<Customer>,
  ) {
    return runInTransaction(this.cards.manager, async (manager) => {
      const customer = await create(manager);
      await this.linkInTransaction(manager, actor, {
        customerId: customer.id,
        cardUid,
      });
      return customer;
    });
  }

  private async linkInTransaction(
    manager: EntityManager,
    actor: JwtPayload,
    dto: LinkStudentCardDto,
  ) {
    // Đăng nhập và máy bán hàng tra cả hai cột, nên một mã không được nằm ở
    // hai thẻ dù khác cột. Unique của DB không chặn được, phải khóa để kiểm tra.
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('student-card',0))`,
    );
    const customer = await this.assertCustomer(manager, actor, dto.customerId);
    const codes = In([dto.cardUid, dto.cardNumber ?? dto.cardUid]);
    if (
      await manager.exists(StudentCard, {
        where: [{ cardUid: codes }, { cardNumber: codes }],
      })
    )
      throw new ConflictException('Thẻ đã được liên kết với khách hàng khác');

    const profile =
      (await manager.findOneBy(StudentProfile, {
        customerId: customer.id,
      })) ??
      (await manager.save(
        StudentProfile,
        manager.create(StudentProfile, {
          customerId: customer.id,
          fullName: customer.fullName,
          createdBy: actor.userId,
        }),
      ));
    const card = await manager.save(
      StudentCard,
      manager.create(StudentCard, {
        studentProfileId: profile.id,
        cardUid: dto.cardUid,
        cardNumber: dto.cardNumber,
        status: COMMON_STATUS.ACTIVE,
        issuedAt: new Date(),
        createdBy: actor.userId,
      }),
    );
    return { customerId: customer.id, ...toCardView(card) };
  }

  async updateStatus(actor: JwtPayload, id: string, status: string) {
    const card = await this.findCard(actor, id);
    await this.cards.update(id, { status, updatedBy: actor.userId });
    return toCardView({ ...card, status });
  }

  async unlink(actor: JwtPayload, id: string) {
    await this.findCard(actor, id);
    await this.cards.delete(id);
    return { id };
  }

  private async findCard(actor: JwtPayload, id: string) {
    const card = await this.cards.findOne({
      where: { id },
      relations: { studentProfile: true },
    });
    if (!card) throw new NotFoundException('Không tìm thấy thẻ');
    await this.assertCustomer(
      this.cards.manager,
      actor,
      card.studentProfile.customerId,
    );
    return card;
  }

  private async assertCustomer(
    manager: EntityManager,
    actor: JwtPayload,
    customerId: string,
  ) {
    const customer = await manager.findOneBy(Customer, { id: customerId });
    if (!customer) throw new NotFoundException('Không tìm thấy khách hàng');
    const account = customer.userId
      ? await manager.findOneBy(User, { id: customer.userId })
      : null;
    if (account && account.role !== USER_ROLE.STUDENT)
      throw new BadRequestException('Không gắn thẻ cho tài khoản nhân viên');
    if (
      actor.userType !== UserType.ADMIN &&
      (!actor.branchId ||
        (account?.branchId ?? customer.branchId) !== actor.branchId)
    )
      throw new ForbiddenException('CROSS_BRANCH_FORBIDDEN');
    return customer;
  }
}

const toCardView = (card: StudentCard) => ({
  id: card.id,
  cardUid: card.cardUid,
  cardNumber: card.cardNumber ?? null,
  status: card.status,
  issuedAt: card.issuedAt ?? null,
  expiredAt: card.expiredAt ?? null,
});
