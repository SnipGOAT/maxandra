import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Req } from '@nestjs/common'
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator'
import { FoldersService, FOLDER_TYPES } from './folders.service'

class FolderDto {
  @IsOptional() @IsString() @Length(1, 40) name?: string
  @IsOptional() @IsString() @MaxLength(9) color?: string
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @IsUUID('4', { each: true }) chatIds?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(FOLDER_TYPES as unknown as string[], { each: true }) types?: string[]
  @IsOptional() @IsNumber() position?: number
}

@Controller('folders')
export class FoldersController {
  constructor(private folders: FoldersService) {}

  @Get() list(@Req() req: any) { return this.folders.list(req.user?.id) }

  @Post() @HttpCode(HttpStatus.CREATED) create(@Req() req: any, @Body() dto: FolderDto) {
    return this.folders.create(req.user?.id, dto)
  }

  @Patch(':id') update(@Param('id') id: string, @Req() req: any, @Body() dto: FolderDto) {
    return this.folders.update(req.user?.id, id, dto)
  }

  @Delete(':id') @HttpCode(HttpStatus.OK) remove(@Param('id') id: string, @Req() req: any) {
    return this.folders.remove(req.user?.id, id)
  }
}
