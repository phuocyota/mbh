import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Customer } from '../../entities/customer.entity';
import { Class } from '../../entities/class.entity';
import { StudentCard } from '../../entities/student-card.entity';
import { StudentProfile } from '../../entities/student-profile.entity';
import { Branch } from '../../entities/branch.entity';
import { BaseService } from '../../common/sql/base.service';
import { ERROR_MESSAGES } from '../../common/constant/error-messages.constant';
import { COMMON_STATUS } from '../../common/constant/constant';
import { UserType } from '../../common/enum/user-type.enum';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';

@Injectable()
export class CustomerService extends BaseService<Customer> {
  constructor(
    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,
    @InjectRepository(StudentCard)
    private studentCardRepository: Repository<StudentCard>,
    @InjectRepository(StudentProfile)
    private studentProfileRepository: Repository<StudentProfile>,
    @InjectRepository(Class)
    private classRepository: Repository<Class>,
    @InjectRepository(Branch)
    private branchRepository: Repository<Branch>,
  ) {
    super(customerRepository);
  }

  protected getEntityName(): string {
    return 'Customer';
  }

  async generateCode(): Promise<string> {
    // nextval reserves each number atomically across concurrent API requests.
    // Skip codes created manually after the sequence migration was applied.
    let customerCode: string;
    do {
      const [row] = await this.customerRepository.query(
        "SELECT nextval('customer_code_seq')::text AS value",
      );
      customerCode = `KH${String(row.value).padStart(6, '0')}`;
    } while (await this.customerRepository.existsBy({ customerCode }));
    return customerCode;
  }

  async findAll(page?: any, size?: any, branchId?: string, getDebt = false) {
    const pagination = normalizePagination(page, size);
    const qb = this.customerRepository
      .createQueryBuilder('customer')
      .leftJoin('users', 'customerUser', 'customerUser.id = customer.user_id')
      .orderBy('customer.createdAt', 'DESC')
      .skip(pagination.skip)
      .take(pagination.size);

    if (getDebt) {
      qb.leftJoinAndSelect('customer.wallet', 'wallet');
    }

    if (branchId) {
      qb.andWhere(
        'COALESCE(customer.branch_id, customerUser.branch_id) = :branchId',
        { branchId },
      );
    }

    const [data, total] = await qb.getManyAndCount();
    const responseData: Customer[] = getDebt
      ? data.map((customer) => {
          const debt = Math.max(0, -Number(customer.wallet?.balance || 0));
          delete (customer as Partial<Customer>).wallet;
          return Object.assign(customer, { debt });
        })
      : data;

    return toPaginationResponse(
      responseData,
      total,
      pagination.page,
      pagination.size,
    );
  }

  async findByUserId(userId: string): Promise<Customer | null> {
    return this.customerRepository.findOne({
      where: { userId },
    });
  }

  async findByUserIdWithStudentAndWallet(
    userId: string,
  ): Promise<Customer | null> {
    return this.customerRepository.findOne({
      where: { userId },
      relations: ['studentProfile', 'wallet'],
    });
  }

  async getUserCustomerInfo(userId: string) {
    const customer = await this.findByUserIdWithStudentAndWallet(userId);

    if (!customer) {
      throw new NotFoundException('Customer not found for this user');
    }

    const classEntity = customer.studentProfile?.classId
      ? await this.classRepository.findOne({
          where: { id: customer.studentProfile.classId },
        })
      : null;

    return {
      fullName: customer.studentProfile?.fullName || customer.fullName,
      phone: customer.phone,
      type: customer.type,
      classId: customer.studentProfile?.classId || null,
      schoolId: classEntity?.schoolId || null,
      studentCode: customer.studentProfile?.studentCode || null,
      walletBalance: customer.wallet?.balance || 0,
      walletStatus: customer.wallet?.status || null,
    };
  }

  async getStudentInfoByUserId(userId: string) {
    const customer = await this.findByUserIdWithStudentAndWallet(userId);

    if (!customer) {
      return {
        school: null,
        class: null,
        walletBalance: 0,
        debtLimit: 0,
        debt: 0,
        availableDebtLimit: 0,
      };
    }

    const classId = customer.studentProfile?.classId;

    let schoolName: string | null = null;
    let className: string | null = null;
    let branchId: string | null = null;
    let branchName: string | null = null;

    if (classId) {
      const classEntity = await this.classRepository.findOne({
        where: { id: classId },
        relations: ['school'],
      });
      className = classEntity?.name || null;
      schoolName = classEntity?.school?.name || null;

      // Học sinh cũ chưa gán chi nhánh thì tìm theo tên trường.
      if (schoolName && !customer.branchId) {
        const branch = await this.branchRepository
          .createQueryBuilder('branch')
          .where('LOWER(branch.name) = LOWER(:schoolName)', { schoolName })
          .getOne();

        branchId = branch?.id || null;
        branchName = branch?.name || null;
      }
    }

    if (customer.branchId) {
      const branch = await this.branchRepository.findOneBy({
        id: customer.branchId,
      });
      branchId = branch?.id || null;
      branchName = branch?.name || null;
    }

    return {
      school: schoolName,
      class: className,
      branchId,
      branchName,
      studentCode: customer.studentProfile?.studentCode || null,
      studentFullName: customer.studentProfile?.fullName || customer.fullName,
      walletBalance: customer.wallet?.balance || 0,
      debtLimit: Math.min(Number(customer.debtLimit || 0), 50000),
      debt: Math.max(0, -Number(customer.wallet?.balance || 0)),
      availableDebtLimit: Math.max(
        0,
        Math.min(Number(customer.debtLimit || 0), 50000) -
          Math.max(0, -Number(customer.wallet?.balance || 0)),
      ),
    };
  }

  async findUserIdByActiveCard(cardId: string): Promise<string> {
    const studentCard = await this.studentCardRepository
      .createQueryBuilder('studentCard')
      .innerJoinAndSelect('studentCard.studentProfile', 'studentProfile')
      .innerJoinAndSelect('studentProfile.customer', 'customer')
      .where(
        '(studentCard.cardUid = :cardId OR studentCard.cardNumber = :cardId)',
        { cardId },
      )
      .getOne();

    if (!studentCard) {
      throw new NotFoundException('Student card not found');
    }

    if (studentCard.status !== COMMON_STATUS.ACTIVE) {
      throw new NotFoundException(`Student card is ${studentCard.status}`);
    }

    if (studentCard.expiredAt && studentCard.expiredAt < new Date()) {
      throw new NotFoundException('Student card is expired');
    }

    const userId = studentCard.studentProfile.customer?.userId;
    if (!userId) {
      throw new NotFoundException(
        'Student card is not linked to a user account',
      );
    }

    return userId;
  }

  async findUserIdByStudentCode(studentCode: string): Promise<string> {
    const studentProfile = await this.studentProfileRepository.findOne({
      where: { studentCode },
      relations: ['customer'],
    });

    if (!studentProfile) {
      throw new NotFoundException('Student with this code not found');
    }

    const userId = studentProfile.customer?.userId;
    if (!userId) {
      throw new NotFoundException(
        'Student profile is not linked to a user account',
      );
    }

    return userId;
  }

  /** ADMIN: mọi khách; học sinh/phụ huynh: chính mình; còn lại: cùng chi nhánh. */
  async assertAccess(actor: JwtPayload, customerId: string) {
    if (actor.userType === UserType.ADMIN) return;
    if (actor.userType === UserType.STUDENT) {
      const owned = await this.customerRepository.existsBy({
        id: customerId,
        userId: actor.userId,
      });
      if (!owned) throw new ForbiddenException('Bạn không có quyền');
      return;
    }
    const allowed =
      !!actor.branchId &&
      (await this.customerRepository
        .createQueryBuilder('customer')
        .leftJoin('users', 'customerUser', 'customerUser.id = customer.user_id')
        .where('customer.id = :customerId', { customerId })
        .andWhere(
          'COALESCE(customer.branch_id, customerUser.branch_id) = :branchId',
          { branchId: actor.branchId },
        )
        .getExists());
    if (!allowed) throw new ForbiddenException('CROSS_BRANCH_FORBIDDEN');
  }

  async findByCardUid(cardUid: string) {
    const studentCard = await this.studentCardRepository
      .createQueryBuilder('studentCard')
      .innerJoinAndSelect('studentCard.studentProfile', 'studentProfile')
      .where(
        '(studentCard.cardUid = :cardUid OR studentCard.cardNumber = :cardUid)',
        { cardUid },
      )
      .getOne();

    if (!studentCard) {
      throw new NotFoundException(`The ${cardUid} card does not exist`);
    }

    if (studentCard.status !== COMMON_STATUS.ACTIVE) {
      throw new NotFoundException(
        `The ${cardUid} card is ${studentCard.status}`,
      );
    }

    const customer = await this.customerRepository.findOne({
      where: { id: studentCard.studentProfile.customerId },
      relations: ['wallet'],
    });

    if (!customer) {
      throw new NotFoundException(
        ERROR_MESSAGES.NOT_FOUND_WITH_ID(
          'Customer',
          studentCard.studentProfile.customerId,
        ),
      );
    }

    return {
      customer,
      card: {
        id: studentCard.id,
        cardUid: studentCard.cardUid,
        cardNumber: studentCard.cardNumber,
        status: studentCard.status,
      },
      wallet: customer.wallet
        ? {
            id: customer.wallet.id,
            balance: Number(customer.wallet.balance),
            status: customer.wallet.status,
          }
        : null,
    };
  }

  async searchCustomers(
    keyword: string,
    page?: number | string,
    size?: number | string,
    branchId?: string,
  ) {
    const pagination = normalizePagination(page, size);
    const qb = this.customerRepository
      .createQueryBuilder('c')
      .leftJoin('users', 'customerUser', 'customerUser.id = c.user_id');

    if (keyword?.trim()) {
      qb.where(
        '(c.full_name ILIKE :kw OR c.customer_code ILIKE :kw OR c.phone ILIKE :kw)',
        { kw: `%${keyword}%` },
      );
    }

    if (branchId) {
      qb.andWhere('COALESCE(c.branch_id, customerUser.branch_id) = :branchId', {
        branchId,
      });
    }

    qb.orderBy('c.createdAt', 'DESC')
      .skip(pagination.skip)
      .take(pagination.size);

    const [data, total] = await qb.getManyAndCount();
    return toPaginationResponse(data, total, pagination.page, pagination.size);
  }
}
