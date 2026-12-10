import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { IsPhone, PHONE_MESSAGE } from '../countries/phone';
import { Role, User } from '../users/user.entity';

class MemberDto {
  @IsString() @IsNotEmpty({ message: 'Nom obligatoire' }) @MaxLength(100) name: string;
  @IsPhone({ message: PHONE_MESSAGE }) phone: string;
  @IsString() @MinLength(8, { message: 'Mot de passe : 8 caractères minimum' }) password: string;
}
class MemberUpdateDto {
  @IsOptional() @IsBoolean() active?: boolean;
}

/**
 * Équipe du back-office VITE (comptes Super Admin).
 * Le fondateur (1er Super Admin, piloté par le .env du serveur) est le seul à ajouter, désactiver ou retirer
 * des membres ; personne ne peut modifier ni supprimer son compte.
 */
@Controller('admin/team')
@Roles(Role.SUPER_ADMIN)
export class TeamController {
  constructor(@InjectRepository(User) private users: Repository<User>) {}

  private founder() {
    return this.users.findOne({ where: { role: Role.SUPER_ADMIN }, order: { createdAt: 'ASC' } });
  }

  private async onlyFounder(me: AuthUser) {
    const f = await this.founder();
    if (!f || f.id !== me.sub) throw new ForbiddenException('Seul le fondateur peut gérer l’équipe');
    return f;
  }

  @Get()
  async list(@CurrentUser() me: AuthUser) {
    const f = await this.founder();
    const rows = await this.users.find({ where: { role: Role.SUPER_ADMIN }, order: { createdAt: 'ASC' } });
    return {
      canManage: f?.id === me.sub,
      members: rows.map((u) => ({ id: u.id, name: u.name, phone: u.phone, active: u.active, createdAt: u.createdAt, founder: u.id === f?.id, me: u.id === me.sub })),
    };
  }

  @Post()
  async add(@CurrentUser() me: AuthUser, @Body() dto: MemberDto) {
    await this.onlyFounder(me);
    if (await this.users.existsBy({ phone: dto.phone })) throw new ConflictException('Ce numéro a déjà un compte VITE');
    await this.users.save(this.users.create({ name: dto.name.trim(), phone: dto.phone, passwordHash: await bcrypt.hash(dto.password, 10), role: Role.SUPER_ADMIN }));
    return this.list(me);
  }

  @Patch(':id')
  async update(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MemberUpdateDto) {
    const f = await this.onlyFounder(me);
    if (id === f.id) throw new BadRequestException('Le compte du fondateur ne peut pas être modifié');
    const u = await this.users.findOneBy({ id, role: Role.SUPER_ADMIN });
    if (!u) throw new NotFoundException('Membre introuvable');
    if (dto.active !== undefined) await this.users.update(u.id, { active: dto.active });
    return this.list(me);
  }

  @Delete(':id')
  async remove(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const f = await this.onlyFounder(me);
    if (id === f.id) throw new BadRequestException('Le compte du fondateur ne peut pas être supprimé');
    const u = await this.users.findOneBy({ id, role: Role.SUPER_ADMIN });
    if (!u) throw new NotFoundException('Membre introuvable');
    try {
      await this.users.delete(u.id);
    } catch {
      throw new BadRequestException('Ce membre a un historique : désactivez-le plutôt');
    }
    return this.list(me);
  }
}
