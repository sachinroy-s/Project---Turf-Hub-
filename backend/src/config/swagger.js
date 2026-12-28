/**
 * OpenAPI 3.0.3 baseline specification for Arena Reserve REST API v1.
 * Domain module paths will be registered incrementally in Phases 4–11.
 */
export function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Arena Reserve API',
      version: '1.0.0',
      description:
        'Multi-vendor sports turf discovery, availability, reservation, and management REST API.',
    },
    servers: [
      {
        url: '/api/v1',
        description: 'Version 1 REST API',
      },
    ],
    tags: [{ name: 'System', description: 'API metadata, liveness, and readiness probes' }],
    paths: {
      '/': {
        get: {
          tags: ['System'],
          summary: 'API root metadata',
          responses: {
            200: {
              description: 'API metadata returned successfully',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ApiSuccess' },
                },
              },
            },
          },
        },
      },
      '/health': {
        get: {
          tags: ['System'],
          summary: 'Liveness health check',
          responses: {
            200: {
              description: 'Process is healthy',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ApiSuccess' },
                },
              },
            },
          },
        },
      },
      '/ready': {
        get: {
          tags: ['System'],
          summary: 'Readiness probe (checks database connectivity)',
          responses: {
            200: { description: 'Service and database are ready' },
            503: { description: 'Database is not ready' },
          },
        },
      },
    },
    components: {
      schemas: {
        ApiSuccess: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string', example: 'OK' },
            data: { type: 'object' },
            meta: { type: 'object' },
          },
        },
        ApiError: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            code: { type: 'string', example: 'VALIDATION_ERROR' },
            message: { type: 'string', example: 'Request validation failed' },
            errors: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field: { type: 'string' },
                  message: { type: 'string' },
                },
              },
            },
            requestId: { type: 'string' },
          },
        },
      },
    },
  };
}
