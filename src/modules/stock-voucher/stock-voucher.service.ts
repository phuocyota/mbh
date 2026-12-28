import { DataSource, EntityManager } from 'typeorm';
import { defaultFreshFoodExpiry } from './stock-import-expiry';
import { prepareImportSerials } from './stock-import-serials';
import {
  Product,
  StockRequest,
  StockLot,
  Supplier,
  Customer,
  User,
} from '../../entities';
import { requestFingerprint } from '../../common/utils/request-fingerprint';
import {
  SALE_REASON_CODES,
  saleDescription,
} from '../../common/utils/sale-description';
import {
  StockMovementService,
  localDate,
} from '../stock/stock-movement.service';
import { CreateMaterialImportDto } from './dto/create-material-import.dto';
import { canUseStockProduct } from '../stock/stock-scope';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  StockReceiptDetail,
  StockReceiptImport,
  StockReceiptExport,
  StockReceiptTransfer,
  Stock,
  StockItem,
  StockFundReceiptReason,
  MoneyVoucher,
  FundReceiptPaid,
  FundReceiptReceived,
  Order,
} from '../../entities';
import { CreateStockVoucherDto } from './dto/create-stock-voucher.dto';
import {
  MATERIAL_IMPORT_REASON_CODE,
  STOCK_PARTY_TYPE,
  STOCK_PAYMENT_STATUS,
  STOCK_VOUCHER_STATUS,
  STOCK_VOUCHER_TYPE,
} from './stock-voucher.constants';
import { FinanceService } from '../finance/finance.service';
import { SupplierService } from '../supplier/supplier.service';
import { StockService } from '../stock/stock.service';
import { DEFAULT_BRANCH_ID } from '../../common/constant/default-branch.constant';
import { PAYMENT_METHOD } from '../../common/constant/constant';
import {
  ACCOUNTING_PURPOSE,
  ACCOUNTING_SOURCE_TYPE,
  MONEY_VOUCHER_TYPE,
} from '../../../packages/accounting/src/index.js';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';
import { SocketService } from '../socket/socket.service';

const DEFERRED_SALE_REASON_CODE = 'BH_TRA_CHAM';
const SUPPLIER_IMPORT_REASON_CODE = 'NHNCC';

@Injectable()
export class StockVoucherService {
  constructor(
    @InjectRepository(StockReceiptDetail)
    private stockReceiptDetailRepository: Repository<StockReceiptDetail>,
    @InjectRepository(StockReceiptImport)
    private stockReceiptImportRepository: Repository<StockReceiptImport>,
    @InjectRepository(StockReceiptExport)
    private stockReceiptExportRepository: Repository<StockReceiptExport>,
    @InjectRepository(StockReceiptTransfer)
    private stockReceiptTransferRepository: Repository<StockReceiptTransfer>,
    @InjectRepository(StockFundReceiptReason)
    private stockFundReceiptReasonRepository: Repository<StockFundReceiptReason>,
    @InjectRepository(StockItem)
    private stockItemRepository: Repository<StockItem>,
    @InjectRepository(MoneyVoucher)
    private moneyVoucherRepository: Repository<MoneyVoucher>,
    @InjectRepository(FundReceiptPaid)
    private fundReceiptPaidRepository: Repository<FundReceiptPaid>,
    @InjectRepository(FundReceiptReceived)
    private fundReceiptReceivedRepository: Repository<FundReceiptReceived>,
    private supplierService: SupplierService,
    private financeService: FinanceService,
    private stockService: StockService,
    private socketService: SocketService,
    private dataSource: DataSource,
    private movements: StockMovementService,
  ) {}

  async findAll(
    page?: number | string,
    size?: number | string,
    branchId?: string,
    filters: {
      productType?: string;
      receiptType?: string;
      salesOnly?: boolean;
    } = {},
  ) {
    const pagination = normalizePagination(page, size);
    const query = this.stockReceiptDetailRepository
      .createQueryBuilder('detail')
      .leftJoinAndSelect('detail.product', 'product')
      .leftJoinAndSelect('detail.importReceipt', 'importReceipt')
      .leftJoinAndSelect('detail.exportReceipt', 'exportReceipt')
      .leftJoinAndSelect('detail.transferReceipt', 'transferReceipt')
      .orderBy('detail.createdAt', 'DESC')
      .skip(pagination.skip)
      .take(pagination.size);

    if (branchId) {
      query.andWhere(
        `(
          importReceipt.branchId = :branchId
          OR exportReceipt.branchId = :branchId
          OR transferReceipt.fromBranchId = :branchId
          OR transferReceipt.toBranchId = :branchId
        )`,
        { branchId },
      );
    }

    if (filters.productType)
      query.andWhere('product.productType = :productType', {
        productType: filters.productType,
      });
    if (filters.receiptType)
      query.andWhere('detail.receiptType = :receiptType', {
        receiptType: filters.receiptType,
      });

    if (filters.salesOnly) {
      query.andWhere(
        'detail.receiptType = :saleType AND exportReceipt.reasonCode IN (:...saleReasons)',
        {
          saleType: STOCK_VOUCHER_TYPE.EXPORT,
          saleReasons: [
            'BH_CASH',
            'BH_BANK',
            'BH_WALLET',
            'BH_CARD',
            DEFERRED_SALE_REASON_CODE,
          ],
        },
      );
    }
    const [data, total] = await query.getManyAndCount();
    const hydratedData = await this.attachMoneyVouchers(data);

    return toPaginationResponse(
      hydratedData,
      total,
      pagination.page,
      pagination.size,
    );
  }

  createImportVoucher(dto: Omit<CreateStockVoucherDto, 'type'>) {
    return this.createVoucher({ ...dto, type: STOCK_VOUCHER_TYPE.IMPORT });
  }

  createMaterialImport(dto: CreateMaterialImportDto, actorId: string) {
    if (
      !dto.items?.length ||
      new Set(dto.items.map((i) => `${i.productId}:${i.lotCode?.trim()}`))
        .size !== dto.items.length
    )
      throw new BadRequestException('MATERIAL_IMPORT_DUPLICATE_PRODUCT_LOT');
    return this.createImportVoucher({
      branchId: dto.branchId,
      actorId,
      requestId: dto.requestId,
      purchasedAt: dto.purchasedAt,
      sourceId: dto.supplierId,
      sourceType: STOCK_PARTY_TYPE.SUPPLIER,
      paymentStatus: dto.paymentStatus,
      reasonCode: dto.reasonCode || MATERIAL_IMPORT_REASON_CODE,
      note: dto.note,
      purpose: 'MATERIAL_IMPORT',
      items: dto.items.map((i) => ({
        productId: i.productId,
        lotCode: i.lotCode.trim(),
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        unitId: i.unitId,
        manufacturedAt: i.manufacturedAt,
        expiresAt: i.expiresAt,
        note: i.note,
      })),
    });
  }

  createExportVoucher(dto: Omit<CreateStockVoucherDto, 'type'>) {
    return this.createVoucher({ ...dto, type: STOCK_VOUCHER_TYPE.EXPORT });
  }

  createSaleVoucher(dto: CreateStockVoucherDto) {
    if (!['CASH', 'BANK_TRANSFER'].includes(dto.paymentMethod || ''))
      throw new BadRequestException('Vui lòng chọn phương thức thanh toán.');
    if (!dto.sourceId || dto.sourceType !== STOCK_PARTY_TYPE.CUSTOMER)
      throw new BadRequestException('Vui lòng chọn khách hàng.');
    if (
      !dto.items?.length ||
      dto.items.some(
        (item) =>
          !Number.isFinite(Number(item.quantity)) ||
          Number(item.quantity) <= 0 ||
          !Number.isFinite(Number(item.unitPrice)) ||
          Number(item.unitPrice) < 0,
      ) ||
      !dto.items.some((item) => Number(item.unitPrice) > 0)
    )
      throw new BadRequestException(
        'Số lượng và đơn giá xuất bán không hợp lệ.',
      );
    return this.createVoucher({
      ...dto,
      type: STOCK_VOUCHER_TYPE.EXPORT,
      purpose: 'SALE',
      referenceId: undefined,
      referenceType: undefined,
      fundId: undefined,
      reasonCode: this.getSalesReasonCode(dto.paymentMethod),
    });
  }

  /** Khi truyền manager, người gọi tự gọi emitVoucherCreated sau khi commit. */
  async createExportFromOrder(
    order: any,
    payment: any,
    manager?: EntityManager,
  ) {
    const exportRepository =
      manager?.getRepository(StockReceiptExport) ??
      this.stockReceiptExportRepository;
    const existingExport = await exportRepository.findOne({
      where: { referenceId: order.id, referenceType: 'order' },
    });
    if (existingExport) {
      return null;
    }

    const items = Array.isArray(order.items)
      ? order.items.map((item: any) => ({
          productId: item.productId,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice || 0),
          note: item.productName,
        }))
      : [];

    if (items.length === 0) {
      return null;
    }

    const isCustomerAdvanceOffset = this.isCustomerAdvanceOffset(
      order,
      payment,
    );
    const reasonCode = isCustomerAdvanceOffset
      ? DEFERRED_SALE_REASON_CODE
      : this.getSalesReasonCode(payment?.method);

    return this.createVoucher({
      branchId: order.branchId,
      requestId: order.id,
      actorId: payment.createdBy,
      type: STOCK_VOUCHER_TYPE.EXPORT,
      sourceId: order.customerId,
      sourceType: order.customerId ? STOCK_PARTY_TYPE.CUSTOMER : undefined,
      referenceId: order.id,
      referenceType: 'order',
      reasonCode,
      note: `Xuất bán theo đơn ${order.orderCode}`,
      items,
    }, manager);
  }

  private isCustomerAdvanceOffset(order: any, payment: any) {
    if (payment?.method !== PAYMENT_METHOD.WALLET) {
      return false;
    }

    const paidAmount = Number(payment?.amount || 0);
    const totalAmount = Number(order?.totalAmount || 0);

    return (
      Number.isFinite(paidAmount) &&
      Number.isFinite(totalAmount) &&
      totalAmount > 0 &&
      paidAmount === totalAmount
    );
  }

  private getSalesReasonCode(paymentMethod?: string) {
    const paymentMethodToReasonCode: Record<string, string> = {
      CASH: 'BH_CASH',
      BANK_TRANSFER: 'BH_BANK',
      QR: 'BH_BANK',
      MOMO: 'BH_BANK',
      AUTO_DEBIT: 'BH_BANK',
      WALLET: 'BH_WALLET',
      CARD: 'BH_CARD',
    };

    return paymentMethod ? paymentMethodToReasonCode[paymentMethod] : undefined;
  }

  private async resolveReceiptReason(code: string | undefined) {
    if (!code) {
      return null;
    }

    return this.stockFundReceiptReasonRepository.findOne({
      where: { code },
    });
  }

  private async resolveSupplierImportReason(
    dto: CreateStockVoucherDto,
    isDebt: boolean,
  ) {
    const reasonCode = dto.reasonCode || SUPPLIER_IMPORT_REASON_CODE;
    const reason = await this.stockFundReceiptReasonRepository.findOne({
      where: {
        code: reasonCode,
        isDebt,
        status: 'active',
      },
    });

    if (!reason) {
      throw new BadRequestException(
        `Active supplier import reason is not configured: code=${reasonCode}, isDebt=${isDebt}`,
      );
    }

    return reason;
  }

  private getSourceId(dto: CreateStockVoucherDto) {
    return dto.sourceId || dto.toId || null;
  }

  private getSourceType(dto: CreateStockVoucherDto) {
    return (dto.sourceType || dto.toType || '').toUpperCase() || null;
  }

  private isPaidSupplierImport(dto: CreateStockVoucherDto) {
    const paymentStatus = String(dto.paymentStatus || '').toUpperCase();
    if (paymentStatus === STOCK_PAYMENT_STATUS.PAID) {
      return true;
    }

    if (
      [STOCK_PAYMENT_STATUS.UNPAID, STOCK_PAYMENT_STATUS.DEBT].includes(
        paymentStatus as any,
      )
    ) {
      return false;
    }

    throw new BadRequestException(
      'paymentStatus must be PAID, UNPAID or DEBT for supplier import',
    );
  }

  private async ensureImportLotTracking(manager: EntityManager, product: Product, actorId?: string) {
    if (product.lotTrackingEnabled) return;
    // Called under the product lock, inside the receipt transaction. Existing
    // unallocated stock must be reconciled, never silently put into a new lot.
    const [balance] = await manager.query(
      `SELECT EXISTS(SELECT 1 FROM stock_items WHERE product_id=$1 AND quantity<>0)
        OR EXISTS(SELECT 1 FROM stock_lots WHERE product_id=$1 AND quantity<>0) AS present`,
      [product.id],
    );
    if (balance.present)
      throw new ConflictException('Hàng hóa đang có tồn chưa phân lô. Cần đối soát và phân bổ tồn hiện có vào các lô trước khi nhập thêm; không cần bật theo dõi lô thủ công.');
    await manager.update(Product, product.id, { lotTrackingEnabled: true, ...(actorId ? { updatedBy: actorId } : {}) });
    product.lotTrackingEnabled = true;
  }

  private async updateStockItemQuantity(
    stockItemRepo: Repository<StockItem>,
    stockId: string,
    productId: string,
    quantityChange: number,
  ) {
    let stockItem = await stockItemRepo.findOne({
      where: { stockId, productId },
    });

    if (!stockItem) {
      stockItem = stockItemRepo.create({
        stockId,
        productId,
        quantity: 0,
      });
    }

    stockItem.quantity = Number(stockItem.quantity) + Number(quantityChange);
    await stockItemRepo.save(stockItem);
  }

  private async incrementStockItemsBulk(
    stockItemRepo: Repository<StockItem>,
    stockId: string,
    items: Array<{ productId: string; quantity: number }>,
  ) {
    if (items.length === 0) {
      return;
    }

    await stockItemRepo
      .createQueryBuilder()
      .insert()
      .into(StockItem)
      .values(
        items.map((item) => ({
          stockId,
          productId: item.productId,
          quantity: item.quantity,
        })),
      )
      .onConflict(
        '("stock_id", "product_id") DO UPDATE SET "quantity" = "stock_items"."quantity" + EXCLUDED."quantity"',
      )
      .execute();
  }

  private async createSupplierImportVoucher(
    dto: CreateStockVoucherDto,
    params: {
      branchId: string;
      sourceId: string;
      sourceType: string;
    },
  ) {
    const { branchId, sourceId, sourceType } = params;
    const supplier = await this.transactionManager!.getRepository(
      Supplier,
    ).findOneBy({ id: sourceId });
    if (!supplier || (supplier.branchId && supplier.branchId !== branchId))
      throw new BadRequestException('SUPPLIER_BRANCH_MISMATCH');
    const totalAmount = dto.items.reduce((sum, item) => {
      return sum + Number(item.quantity) * Number(item.unitPrice || 0);
    }, 0);
    const isPaid = this.isPaidSupplierImport(dto);
    const reason = await this.resolveSupplierImportReason(dto, !isPaid);
    const paymentStatus = isPaid
      ? STOCK_PAYMENT_STATUS.PAID
      : STOCK_PAYMENT_STATUS.DEBT;
    const branchStock = await this.stockService.getOrCreateBranchStock(
      branchId,
      this.transactionManager,
    );
    const headerReceipt = await this.stockReceiptImportRepository.save(
      this.stockReceiptImportRepository.create({
        code: `NK${Date.now()}`,
        branchId,
        fromId: sourceId,
        fromType: sourceType,
        createdBy: dto.actorId,
        referenceId: dto.referenceId,
        referenceType: dto.referenceType,
        reasonCode: reason.code,
        paymentStatus,
        totalAmount,
        status: STOCK_VOUCHER_STATUS.COMPLETED,
        note: dto.note,
      }),
    );

    const detailEntities = this.stockReceiptDetailRepository.create(
      dto.items.map((dtoItem) => ({
        createdBy: dto.actorId,
        productId: dtoItem.productId,
        quantity: Number(dtoItem.quantity),
        inputDetails: (dtoItem as any).inputDetails || null,
        receiptType: STOCK_VOUCHER_TYPE.IMPORT,
        fromId: sourceId,
        toId: branchId,
        fromType: sourceType,
        toType: STOCK_PARTY_TYPE.BRANCH,
        importId: headerReceipt.id,
      })),
    );
    const savedDetails =
      await this.stockReceiptDetailRepository.save(detailEntities);

    for (const item of dto.items)
      await this.movements.change(
        this.transactionManager!,
        branchStock.id,
        item.productId,
        Number(item.quantity),
        headerReceipt.id,
        item,
      );

    if (totalAmount > 0) {
      if (isPaid) {
        await this.supplierService.recordPurchase(
          sourceId,
          totalAmount,
          this.transactionManager,
        );
        await this.financeService.createMoneyVoucher(
          {
            type: MONEY_VOUCHER_TYPE.PAYMENT,
            branchId,
            fundId: dto.fundId,
            amount: totalAmount,
            supplierId: sourceId,
            purpose: ACCOUNTING_PURPOSE.STOCK_IMPORT,
            reasonCode: reason.code,
            refType: ACCOUNTING_SOURCE_TYPE.STOCK_VOUCHER,
            refId: headerReceipt.id,
            note: dto.note,
          },
          this.transactionManager,
        );
      } else {
        await this.supplierService.recordPurchaseDebt(
          {
            supplierId: sourceId,
            amount: totalAmount,
            refType: ACCOUNTING_SOURCE_TYPE.STOCK_VOUCHER,
            refId: headerReceipt.id,
            note: dto.note,
          },
          this.transactionManager,
        );
      }
    }

    const result = await this.stockReceiptDetailRepository.find({
      where: savedDetails.map((detail) => ({ id: detail.id })),
      relations: ['product', 'importReceipt'],
    });

    const attached = await this.attachMoneyVouchers(result);
    if (dto.purpose !== 'MATERIAL_IMPORT') return attached;
    return Promise.all(
      attached.map(async (detail) => {
        const input = detail.inputDetails;
        const lot = await this.transactionManager!.getRepository(
          StockLot,
        ).findOneByOrFail({
          stockId: branchStock.id,
          productId: detail.productId,
          lotCode: input!.lotCode,
        });
        return {
          ...detail,
          lot: {
            id: lot.id,
            lotCode: lot.lotCode,
            stockId: lot.stockId,
            productId: lot.productId,
            manufacturedAt: lot.manufacturedAt,
            expiresAt: lot.expiresAt,
            quantity: Number(lot.quantity),
            status: 'IN STOCK',
          },
        };
      }),
    );
  }

  private async attachMoneyVouchers(details: StockReceiptDetail[]) {
    const importReceiptIds = [
      ...new Set(
        details
          .map((detail) => detail.importReceipt?.id || detail.importId)
          .filter((id): id is string => !!id),
      ),
    ];
    const exportReceiptIds = [
      ...new Set(
        details
          .map((detail) => detail.exportReceipt?.id || detail.exportId)
          .filter((id): id is string => !!id),
      ),
    ];
    const exportOrderIds = [
      ...new Set(
        details
          .map((detail) =>
            detail.exportReceipt?.referenceType === 'order'
              ? detail.exportReceipt.referenceId
              : null,
          )
          .filter((id): id is string => !!id),
      ),
    ];

    if (
      !importReceiptIds.length &&
      !exportReceiptIds.length &&
      !exportOrderIds.length
    ) {
      return details;
    }

    const voucherWhere = [
      ...(importReceiptIds.length
        ? [
            {
              type: MONEY_VOUCHER_TYPE.PAYMENT,
              refType: ACCOUNTING_SOURCE_TYPE.STOCK_VOUCHER,
              refId: In(importReceiptIds),
            },
            {
              type: MONEY_VOUCHER_TYPE.PAYMENT,
              refType: ACCOUNTING_SOURCE_TYPE.STOCK_RECEIPT_DETAIL,
              refId: In(importReceiptIds),
            },
          ]
        : []),
      ...(exportReceiptIds.length
        ? [
            {
              type: MONEY_VOUCHER_TYPE.RECEIPT,
              refType: ACCOUNTING_SOURCE_TYPE.STOCK_VOUCHER,
              refId: In(exportReceiptIds),
            },
            {
              type: MONEY_VOUCHER_TYPE.RECEIPT,
              refType: ACCOUNTING_SOURCE_TYPE.STOCK_RECEIPT_DETAIL,
              refId: In(exportReceiptIds),
            },
          ]
        : []),
      ...(exportOrderIds.length
        ? [
            {
              type: MONEY_VOUCHER_TYPE.RECEIPT,
              refType: ACCOUNTING_SOURCE_TYPE.ORDER,
              refId: In(exportOrderIds),
            },
            {
              type: MONEY_VOUCHER_TYPE.RECEIPT,
              orderId: In(exportOrderIds),
            },
          ]
        : []),
    ];
    const moneyVouchers = voucherWhere.length
      ? await this.moneyVoucherRepository.find({
          where: voucherWhere,
          relations: ['fund', 'supplier', 'customer', 'order'],
        })
      : [];
    const paymentVoucherByImportId = new Map(
      moneyVouchers
        .filter((voucher) => voucher.type === MONEY_VOUCHER_TYPE.PAYMENT)
        .map((voucher) => [voucher.refId, voucher]),
    );
    const receiptVoucherByExportId = new Map(
      moneyVouchers
        .filter((voucher) => voucher.type === MONEY_VOUCHER_TYPE.RECEIPT)
        .filter((voucher) => exportReceiptIds.includes(voucher.refId))
        .map((voucher) => [voucher.refId, voucher]),
    );
    const receiptVoucherByOrderId = new Map(
      moneyVouchers
        .filter((voucher) => voucher.type === MONEY_VOUCHER_TYPE.RECEIPT)
        .filter(
          (voucher) =>
            voucher.orderId || voucher.refType === ACCOUNTING_SOURCE_TYPE.ORDER,
        )
        .map((voucher) => [voucher.orderId || voucher.refId, voucher]),
    );
    const paymentVoucherIds = moneyVouchers
      .filter((voucher) => voucher.type === MONEY_VOUCHER_TYPE.PAYMENT)
      .map((voucher) => voucher.id);
    const paidReceipts = paymentVoucherIds.length
      ? await this.fundReceiptPaidRepository.find({
          where: { moneyVoucherId: In(paymentVoucherIds) },
          relations: ['fund', 'details'],
        })
      : [];
    const paidReceiptByMoneyVoucherId = new Map(
      paidReceipts.map((receipt) => [receipt.moneyVoucherId, receipt]),
    );
    const receiptVoucherIds = moneyVouchers
      .filter((voucher) => voucher.type === MONEY_VOUCHER_TYPE.RECEIPT)
      .map((voucher) => voucher.id);
    const receivedReceipts = receiptVoucherIds.length
      ? await this.fundReceiptReceivedRepository.find({
          where: { moneyVoucherId: In(receiptVoucherIds) },
          relations: ['fund', 'details'],
        })
      : [];
    const receivedReceiptByMoneyVoucherId = new Map(
      receivedReceipts.map((receipt) => [receipt.moneyVoucherId, receipt]),
    );

    return details.map((detail) => {
      const importReceipt = detail.importReceipt;
      if (importReceipt) {
        const paymentVoucher = paymentVoucherByImportId.get(importReceipt.id);
        if (paymentVoucher) {
          (importReceipt as any).paymentVoucher = paymentVoucher;
          (importReceipt as any).moneyVoucher = paymentVoucher;
          const paidReceipt = paidReceiptByMoneyVoucherId.get(
            paymentVoucher.id,
          );
          if (paidReceipt) {
            (importReceipt as any).paidReceipt = paidReceipt;
            (importReceipt as any).paymentReceipt = paidReceipt;
          }
        }
      }

      const exportReceipt = detail.exportReceipt;
      if (exportReceipt) {
        const receiptVoucher =
          receiptVoucherByExportId.get(exportReceipt.id) ||
          (exportReceipt.referenceType === 'order'
            ? receiptVoucherByOrderId.get(exportReceipt.referenceId)
            : undefined);
        if (receiptVoucher) {
          if (
            exportReceipt.reasonCode &&
            SALE_REASON_CODES.includes(exportReceipt.reasonCode)
          ) {
            const code =
              receiptVoucher.order?.orderCode ||
              exportReceipt.note?.match(
                /^Xuất (?:kho theo đơn hàng|bán theo đơn)\s+(\S+)/i,
              )?.[1] ||
              exportReceipt.code;
            exportReceipt.note = saleDescription(
              'export',
              code,
              exportReceipt.note,
            );
          }
          (exportReceipt as any).receiptVoucher = receiptVoucher;
          (exportReceipt as any).moneyVoucher = receiptVoucher;
          const receivedReceipt = receivedReceiptByMoneyVoucherId.get(
            receiptVoucher.id,
          );
          if (receivedReceipt) {
            (exportReceipt as any).receivedReceipt = receivedReceipt;
            (exportReceipt as any).paymentReceipt = receivedReceipt;
          }
        }
      }

      return detail;
    });
  }

  async createVoucher(dto: CreateStockVoucherDto, manager?: EntityManager) {
    if (!manager) {
      const result = await this.dataSource.transaction((m) =>
        this.createVoucher(dto, m),
      );
      const branches = [
        ...new Set([
          dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID,
          ...(dto.type === 'TRANSFER' && dto.toBranchId
            ? [dto.toBranchId]
            : []),
        ]),
      ];
      for (const branchId of branches) {
        this.emitVoucherCreated(dto.type, branchId);
      }
      return result;
    }
    const scoped = Object.create(this) as StockVoucherService;
    for (const key of Object.keys(this)) {
      const value = (this as any)[key];
      if (value instanceof Repository)
        (scoped as any)[key] = manager.getRepository(value.target);
    }
    (scoped as any).transactionManager = manager;
    return scoped.createVoucherInTransaction(dto);
  }
  emitVoucherCreated(type: string, branchId: string) {
    this.emitDashboardUpdate(type, branchId);
    this.socketService.emitKitchenConsumptionUpdated(branchId, {
      branchId,
      resource: 'stock-vouchers',
    });
  }

  private transactionManager?: EntityManager;
  private async createVoucherInTransaction(dto: CreateStockVoucherDto) {
    const manager = this.transactionManager!;
    const originalRequest = dto;
    const requestId = (dto as any).requestId;
    if (requestId) {
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [requestId],
      );
      const previous = await manager.getRepository(StockRequest).findOneBy({
        branchId: dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID,
        requestId,
      });
      if (previous) {
        if (previous.payloadHash !== requestFingerprint(dto))
          throw new ConflictException('IDEMPOTENCY_PAYLOAD_CONFLICT');
        return previous.result;
      }
    }
    if (!Array.isArray(dto.items) || !dto.items.length)
      throw new BadRequestException('VOUCHER_ITEMS_REQUIRED');
    if ((dto as any).purpose === 'DISPOSAL' && !dto.note?.trim())
      throw new BadRequestException('DISPOSAL_REASON_REQUIRED');
    const branchLocks = [
      ...new Set([
        dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID,
        ...(dto.type === 'TRANSFER' ? [dto.toBranchId!] : []),
      ]),
    ].sort();
    for (const branch of branchLocks)
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['stock-branch:' + branch],
      );
    if (
      dto.type === STOCK_VOUCHER_TYPE.IMPORT &&
      dto.reasonCode === MATERIAL_IMPORT_REASON_CODE
    ) {
      dto = { ...dto, purpose: 'MATERIAL_IMPORT' };
    }
    if (dto.purpose === 'SALE') {
      const customer = await manager
        .getRepository(Customer)
        .findOneBy({ id: dto.sourceId });
      const linkedUser =
        customer?.userId && !customer.branchId
          ? await manager.getRepository(User).findOneBy({ id: customer.userId })
          : null;
      if (
        !customer ||
        (customer.branchId || linkedUser?.branchId) !== dto.branchId
      )
        throw new BadRequestException(
          'Khách hàng không thuộc chi nhánh xuất bán.',
        );
    }
    await this.movements.lockProducts(
      manager,
      dto.items.map((item) => item.productId),
    );
    const purchasedAt = dto.purchasedAt || new Date().toISOString();
    const normalized = [] as any[];
    for (const rawItem of dto.items) {
      const item = { ...rawItem };
      const product = await manager
        .getRepository(Product)
        .findOneBy({ id: item.productId });
      if (!product) throw new BadRequestException('PRODUCT_NOT_FOUND');
      if (dto.type === 'IMPORT')
        item.expiresAt = defaultFreshFoodExpiry(
          product.isFreshFood,
          purchasedAt,
          item.expiresAt,
        );
      if (dto.purpose === 'MATERIAL_IMPORT') {
        if (!['INGREDIENT', 'FUEL'].includes(product.productType || ''))
          throw new BadRequestException(
            'Chỉ được nhập sản phẩm nguyên liệu hoặc nhiên liệu.',
          );
        if (!product.baseUnitId)
          throw new BadRequestException(
            'Nguyên liệu cần có đơn vị tồn chuẩn trước khi nhập.',
          );
        if (!item.lotCode?.trim())
          throw new BadRequestException('Vui lòng nhập mã lô.');
        if (item.expiresAt && item.expiresAt < localDate())
          throw new BadRequestException('Không thể nhập lô đã hết hạn.');
      }
      if (
        !(await canUseStockProduct(
          manager,
          product,
          dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID,
        ))
      )
        throw new BadRequestException('CROSS_BRANCH_PRODUCT');
      // An import lot code is an instruction to track the received stock by lot,
      // including ordinary goods. Persist the flag atomically for later exports.
      if (dto.type === 'IMPORT' && item.lotCode?.trim()) {
        item.lotCode = item.lotCode.trim();
        await this.ensureImportLotTracking(manager, product, dto.actorId);
      }
      const quantity = await this.movements.normalize(manager, product, item);
      const serialInput = prepareImportSerials(item, dto.type, quantity);
      if (serialInput.serials.length) {
        // The branch advisory lock above serializes imports, including duplicate checks.
        const duplicates = await manager.query(
          `SELECT 1 FROM stock_receipt_detail d
           JOIN stock_receipt_import r ON r.id = d.import_id
           WHERE r.branch_id = $1 AND d.product_id = $2
             AND (d.input_details->'serials') ?| $3::text[] LIMIT 1`,
          [
            dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID,
            item.productId,
            serialInput.serials,
          ],
        );
        if (duplicates.length)
          throw new BadRequestException(
            'Serial đã được nhập cho sản phẩm này trong chi nhánh.',
          );
      }
      normalized.push({
        ...item,
        actorId: dto.actorId,
        quantity,
        inputDetails: {
          ...serialInput,
          purchasedAt:
            dto.type === 'IMPORT' ? purchasedAt : null,
          unitId: item.unitId || product.baseUnitId || null,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice || 0),
          lotCode: item.lotCode || null,
          manufacturedAt: item.manufacturedAt || null,
          expiresAt: item.expiresAt || null,
          allocations: item.allocations || [],
        },
        unitPrice:
          (Number(item.unitPrice || 0) * Number(item.quantity)) / quantity,
      });
    }
    dto = { ...dto, items: normalized };
    const type = dto.type.toUpperCase();

    const totalAmount = dto.items.reduce((sum, item) => {
      return sum + Number(item.quantity) * Number(item.unitPrice || 0);
    }, 0);

    const branchId = dto.branchId || dto.fromBranchId || DEFAULT_BRANCH_ID;
    const sourceId = this.getSourceId(dto);
    const sourceType = this.getSourceType(dto);
    if (
      type === STOCK_VOUCHER_TYPE.IMPORT &&
      sourceType === STOCK_PARTY_TYPE.SUPPLIER
    ) {
      const result = await this.createSupplierImportVoucher(dto, {
        branchId,
        sourceId: sourceId!,
        sourceType,
      });
      if (requestId)
        await manager.getRepository(StockRequest).save({
          branchId,
          requestId,
          result,
          payloadHash: requestFingerprint(originalRequest),
        });
      return result;
    }

    let branchStock: Stock | null = null;
    let fromStock: Stock | null = null;
    let toStock: Stock | null = null;

    if (
      type === STOCK_VOUCHER_TYPE.IMPORT ||
      type === STOCK_VOUCHER_TYPE.EXPORT
    ) {
      branchStock = await this.stockService.getOrCreateBranchStock(
        branchId,
        this.transactionManager,
      );
    } else if (type === STOCK_VOUCHER_TYPE.TRANSFER) {
      if (!dto.fromBranchId || !dto.toBranchId) {
        throw new BadRequestException(
          'Both fromBranchId and toBranchId are required for stock transfers',
        );
      }
      fromStock = await this.stockService.getOrCreateBranchStock(
        dto.fromBranchId,
        this.transactionManager,
      );
      toStock = await this.stockService.getOrCreateBranchStock(
        dto.toBranchId,
        this.transactionManager,
      );
    }

    const reason = dto.reasonCode
      ? await this.resolveReceiptReason(dto.reasonCode)
      : null;
    const reasonCode = reason?.code || dto.reasonCode || undefined;
    let headerReceipt:
      | StockReceiptImport
      | StockReceiptExport
      | StockReceiptTransfer;
    let receiptNote = dto.note;

    if (type === STOCK_VOUCHER_TYPE.IMPORT) {
      const code = `NK${Date.now()}`;
      headerReceipt = await this.stockReceiptImportRepository.save(
        this.stockReceiptImportRepository.create({
          code,
          branchId,
          fromId: sourceId || undefined,
          createdBy: dto.actorId,
          fromType: sourceType || undefined,
          referenceId: dto.referenceId,
          referenceType: dto.referenceType,
          reasonCode: reasonCode || undefined,
          totalAmount,
          status: STOCK_VOUCHER_STATUS.COMPLETED,
          note: dto.note,
        }),
      );
    } else if (type === STOCK_VOUCHER_TYPE.EXPORT) {
      const code = `XK${Date.now()}`;
      let exportNote = dto.note;
      if (reasonCode && SALE_REASON_CODES.includes(reasonCode)) {
        const order =
          dto.referenceType === 'order' && dto.referenceId
            ? await manager
                .getRepository(Order)
                .findOneBy({ id: dto.referenceId })
            : null;
        const saleCode = order?.orderCode || code;
        exportNote = saleDescription('export', saleCode, dto.note);
        receiptNote = saleDescription('receipt', saleCode, dto.note);
      }
      headerReceipt = await this.stockReceiptExportRepository.save(
        this.stockReceiptExportRepository.create({
          code,
          branchId,
          toId: sourceId || undefined,
          createdBy: dto.actorId,
          toType: sourceType || undefined,
          referenceId: dto.referenceId,
          referenceType: dto.referenceType,
          reasonCode: reasonCode || undefined,
          totalAmount,
          status: STOCK_VOUCHER_STATUS.COMPLETED,
          note: exportNote,
        }),
      );
    } else {
      const code = `CK${Date.now()}`;
      headerReceipt = await this.stockReceiptTransferRepository.save(
        this.stockReceiptTransferRepository.create({
          code,
          fromBranchId: dto.fromBranchId!,
          createdBy: dto.actorId,
          toBranchId: dto.toBranchId!,
          status: STOCK_VOUCHER_STATUS.COMPLETED,
          receivedAt: new Date(),
          totalAmount,
          note: dto.note,
        }),
      );
    }

    const savedDetails: StockReceiptDetail[] = [];

    for (const dtoItem of dto.items) {
      const quantity = Number(dtoItem.quantity);
      let fromId: string | null = null;
      let toId: string | null = null;
      let fromType: string = STOCK_PARTY_TYPE.STOCK;
      let toType: string = STOCK_PARTY_TYPE.STOCK;

      if (type === STOCK_VOUCHER_TYPE.IMPORT) {
        fromId = sourceId;
        fromType = sourceType || STOCK_PARTY_TYPE.SUPPLIER;
        if (sourceType === STOCK_PARTY_TYPE.BRANCH && sourceId) {
          await this.stockService.getOrCreateBranchStock(
            sourceId,
            this.transactionManager,
          );
        }
        toId = branchId;
        toType = STOCK_PARTY_TYPE.BRANCH;
      } else if (type === STOCK_VOUCHER_TYPE.EXPORT) {
        fromId = branchId;
        fromType = STOCK_PARTY_TYPE.BRANCH;
        if (sourceType === STOCK_PARTY_TYPE.BRANCH && sourceId) {
          await this.stockService.getOrCreateBranchStock(
            sourceId,
            this.transactionManager,
          );
          toId = sourceId;
          toType = STOCK_PARTY_TYPE.BRANCH;
        } else {
          toId = sourceId || dto.referenceId || null;
          toType = sourceType || STOCK_PARTY_TYPE.CUSTOMER;
        }
      } else if (type === STOCK_VOUCHER_TYPE.TRANSFER) {
        fromId = fromStock!.id;
        fromType = STOCK_PARTY_TYPE.STOCK;
        toId = toStock!.id;
        toType = STOCK_PARTY_TYPE.STOCK;
      }

      if (type === 'EXPORT' && dto.referenceType === 'order' && !(dtoItem as any).allocations) {
        const allocations = await this.movements.allocateFefo(
          manager,
          branchStock!.id,
          dtoItem.productId,
          quantity,
        );
        if (allocations) {
          (dtoItem as any).allocations = allocations;
          (dtoItem as any).inputDetails.allocations = allocations;
        }
      }

      const detailData = {
        createdBy: dto.actorId,
        productId: dtoItem.productId,
        quantity,
        inputDetails: (dtoItem as any).inputDetails || null,
        receiptType: type,
        fromId,
        toId,
        fromType,
        toType,
        importId:
          type === STOCK_VOUCHER_TYPE.IMPORT ? headerReceipt.id : undefined,
        exportId:
          type === STOCK_VOUCHER_TYPE.EXPORT ? headerReceipt.id : undefined,
        transferId:
          type === STOCK_VOUCHER_TYPE.TRANSFER ? headerReceipt.id : undefined,
      };

      const detail = await this.stockReceiptDetailRepository.save(
        this.stockReceiptDetailRepository.create(detailData),
      );
      savedDetails.push(detail);

      if (type === 'IMPORT')
        await this.movements.change(
          manager,
          branchStock!.id,
          dtoItem.productId,
          quantity,
          headerReceipt.id,
          dtoItem,
        );
      if (type === 'EXPORT')
        await this.movements.change(
          manager,
          branchStock!.id,
          dtoItem.productId,
          -quantity,
          headerReceipt.id,
          { ...dtoItem, allowExpired: (dto as any).purpose === 'DISPOSAL' },
        );
      if (type === 'TRANSFER') {
        await this.movements.change(
          manager,
          fromStock!.id,
          dtoItem.productId,
          -quantity,
          headerReceipt.id,
          dtoItem,
        );
        const product = await manager
          .getRepository(Product)
          .findOneByOrFail({ id: dtoItem.productId });
        if (product.lotTrackingEnabled) {
          for (const a of (dtoItem as any).allocations) {
            const lot = await manager
              .getRepository(StockLot)
              .findOneByOrFail({ id: a.lotId });
            await this.movements.change(
              manager,
              toStock!.id,
              dtoItem.productId,
              Number(a.quantity),
              headerReceipt.id,
              { ...lot, actorId: dto.actorId },
            );
          }
        } else
          await this.movements.change(
            manager,
            toStock!.id,
            dtoItem.productId,
            quantity,
            headerReceipt.id,
            { actorId: dto.actorId },
          );
      }
    }

    const createsFundReceipt =
      type === STOCK_VOUCHER_TYPE.EXPORT &&
      totalAmount > 0 &&
      reasonCode !== DEFERRED_SALE_REASON_CODE &&
      Boolean(reasonCode || dto.fundId);

    if (createsFundReceipt) {
      if (!reasonCode) {
        throw new BadRequestException(
          'reasonCode is required to resolve fund from accounting_formula',
        );
      }

      await this.financeService.createMoneyVoucher(
        {
          type: MONEY_VOUCHER_TYPE.RECEIPT,
          branchId,
          fundId: dto.fundId,
          amount: totalAmount,
          orderId: dto.referenceType === 'order' ? dto.referenceId : undefined,
          purpose: ACCOUNTING_PURPOSE.STOCK_EXPORT,
          customerId:
            sourceType === STOCK_PARTY_TYPE.CUSTOMER
              ? sourceId || undefined
              : undefined,
          reasonCode,
          refType:
            dto.referenceType === 'order'
              ? ACCOUNTING_SOURCE_TYPE.ORDER
              : ACCOUNTING_SOURCE_TYPE.STOCK_VOUCHER,
          refId: dto.referenceId || headerReceipt.id,
          note: receiptNote,
        },
        this.transactionManager,
      );
    }

    const receiptRelation =
      type === STOCK_VOUCHER_TYPE.IMPORT
        ? 'importReceipt'
        : type === STOCK_VOUCHER_TYPE.EXPORT
          ? 'exportReceipt'
          : 'transferReceipt';

    const result = await this.stockReceiptDetailRepository.find({
      where: savedDetails.map((detail) => ({ id: detail.id })),
      relations: ['product', receiptRelation],
    });

    const attachedResult = await this.attachMoneyVouchers(result);
    if (requestId)
      await manager.getRepository(StockRequest).save({
        branchId,
        requestId,
        result: attachedResult,
        payloadHash: requestFingerprint(originalRequest),
      });
    return attachedResult;
  }

  private emitDashboardUpdate(action: string, branchId?: string) {
    this.socketService.emitDashboardUpdated({
      source: 'stock-voucher',
      action,
      branchId,
    });
  }
}
