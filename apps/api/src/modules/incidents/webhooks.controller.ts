/**
 * @nexus/api - Signed Incident Webhook Controller
 * Phase 20: POST /webhooks/incidents (HMAC-SHA256 verified + 5-min replay protection)
 */

import { Body, Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type CreateIncidentResponseDTO,
  IncidentWebhookPayload,
  type IncidentWebhookPayloadDTO,
} from '@nexus/contracts';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';

import {
  IncidentsService,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from './incidents.service';

interface RequestWithRawBody {
  readonly rawBody?: Buffer | undefined;
}

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Post('incidents')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({
    name: WEBHOOK_SIGNATURE_HEADER,
    required: true,
    description:
      'HMAC-SHA256 signature header formatted as sha256=<hex> over "<timestamp>.<rawBody>"',
  })
  @ApiHeader({
    name: WEBHOOK_TIMESTAMP_HEADER,
    required: true,
    description: 'Unix epoch timestamp in seconds (5-minute replay protection window)',
  })
  @ApiOperation({
    summary: 'Ingest an HMAC-SHA256 signed monitoring webhook into an organization incident',
  })
  async ingestIncidentWebhook(
    @Req() request: RequestWithRawBody,
    @Headers(WEBHOOK_SIGNATURE_HEADER) signatureHeader: string | undefined,
    @Headers(WEBHOOK_TIMESTAMP_HEADER) timestampHeader: string | undefined,
    @Body(new ZodValidationPipe(IncidentWebhookPayload)) body: IncidentWebhookPayloadDTO
  ): Promise<CreateIncidentResponseDTO> {
    const rawBody =
      request.rawBody !== undefined ? request.rawBody.toString('utf8') : JSON.stringify(body);
    return this.incidentsService.ingestSignedWebhook({
      payload: body,
      rawBody,
      signatureHeader,
      timestampHeader,
    });
  }
}
