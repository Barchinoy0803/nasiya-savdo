import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateBuyDto } from './dto/create-buy.dto';
import { UpdateBuyDto } from './dto/update-buy.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { NotificationService } from 'src/notification/notification.service';

@Injectable()
export class BuyService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) {}

async create(data: CreateBuyDto, userId: string) {
  const partner = await this.prisma.partners.findUnique({
    where: { id: data.partnerId },
  });

  if (!partner) throw new NotFoundException('Partner topilmadi');
  if (partner.role !== 'seller') {
    throw new BadRequestException('Buy faqat seller bilan bolishi mumkin');
  }

  let product 

  // If product exists, get it
  if (data.productId) {
    product = await this.prisma.product.findUnique({
      where: { id: data.productId },
    });
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
  } else {
    // New product case
    if (!data.title || !data.categoryId) {
      throw new BadRequestException(
        'Yangi mahsulot yaratish uchun title va categoryId kerak',
      );
    }

    const searchprd = await this.prisma.product.findFirst({
      where: { title: data.title },
    });
    if (searchprd) {
      throw new BadRequestException('Bu product omborda bor');
    }
  }

  const totalBuyAmount = data.buyPrice * data.quantity;

  // Use transaction for both product update/create and buy creation
  const [createdBuy] = await this.prisma.$transaction(async (tx) => {
    let productId: string;

    if (!product) {
      // Create new product
      const newProduct = await tx.product.create({
        data: {
          title: data.title!,
          categoryId: data.categoryId!,
          quantity: data.quantity,
          totalPrice: totalBuyAmount,
          price: data.buyPrice,
          units: data.units,
          comment: data.comment,
        },
      });
      productId = newProduct.id;
      product = newProduct;
    } else {
      // Update existing product
      const oldQuantity = product.quantity ?? 0;
      const oldTotalPrice = product.totalPrice ?? 0;

      const newQuantity = oldQuantity + data.quantity;
      const newTotalPrice = oldTotalPrice + totalBuyAmount;
      const newAvgPrice = newTotalPrice / newQuantity;

      const updatedProduct = await tx.product.update({
        where: { id: product.id },
        data: {
          quantity: newQuantity,
          totalPrice: newTotalPrice,
          price: newAvgPrice,
        },
      });
      productId = updatedProduct.id;
      product = updatedProduct;
    }

    // Create Buy
    const createdBuy = await tx.buy.create({
      data: {
        userId,
        partnerId: data.partnerId,
        productId,
        quantity: data.quantity,
        buyPrice: data.buyPrice,
        comment: data.comment,
        totalPrice: totalBuyAmount,
      },
    });

    // Update partner balance
    await tx.partners.update({
      where: { id: data.partnerId },
      data: {
        balance: { increment: totalBuyAmount },
      },
    });

    return [createdBuy];
  });

  const message = `${partner.fullname} partnerdan "${product.title}" mahsuloti ${data.quantity} dona sotib olindi.`;
  await this.notificationService.notifyAllUsers(message);

  return createdBuy;
}


  async findAll(query: {
    page?: number;
    limit?: number;
    sortBy?: string;
    order?: 'asc' | 'desc';
    partnerId?: string;
    productId?: string;
  }) {
    const {
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      order = 'desc',
      partnerId,
      productId,
    } = query;

    const skip = (page - 1) * limit;

    const where: any = {};


    if (partnerId) where.partnerId = partnerId;
    if (productId) where.productId = productId;

    const [data, total] = await this.prisma.$transaction([
      this.prisma.buy.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: order },
        include: {
          user: { select: { fname: true, lname: true } },
          partner: { select: { fullname: true, phone: true } },
          product: { select: { title: true, price: true } },
        },
      }),

      this.prisma.buy.count({ where }),
    ]);

    return {
      data,
      total,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string) {
    const buy = await this.prisma.buy.findUnique({
      where: { id },
      include: {
        user: { select: { fname: true, lname: true } },
        partner: { select: { fullname: true } },
        product: { select: { title: true } },
      },
    });
    if (!buy) throw new NotFoundException('topilmadi');
    return buy;
  }

  async update(id: string, data: UpdateBuyDto) {
    const buy = await this.prisma.buy.findUnique({ where: { id } });
    if (!buy) throw new NotFoundException('topilmadi');

    return await this.prisma.buy.update({
      where: { id },
      data,
    });
  }

  async remove(id: string) {
    const buy = await this.prisma.buy.findUnique({ where: { id } });
    if (!buy) throw new NotFoundException('topilmadi');

    return await this.prisma.buy.delete({ where: { id } });
  }
}
