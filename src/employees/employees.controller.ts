import { DeepSecInterceptor } from 'oracledb/plugins/integrations/nestjs';
import { Controller, Get, Header, UseGuards, UseInterceptors } from '@nestjs/common';
import { AzureSessionGuard } from '../auth/azure-session.guard';
import { EmployeesService } from './employees.service';

@Controller('api')
@UseGuards(AzureSessionGuard)
// Propagate this controller's authenticated HTTP identity through the driver.
@UseInterceptors(DeepSecInterceptor)
export class EmployeesController {
  constructor(private readonly database: EmployeesService) {}

  @Get('query')
  @Header('Cache-Control', 'no-store')
  query() {
    return this.database.runQuery();
  }
}
