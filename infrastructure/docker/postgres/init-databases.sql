-- Initialize PostgreSQL databases and extensions for NEXUS local infrastructure.
-- Primary relational database (nexus_relational) is created via POSTGRES_DB.

SELECT 'CREATE DATABASE nexus_temporal'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'nexus_temporal')\gexec

SELECT 'CREATE DATABASE nexus_temporal_visibility'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'nexus_temporal_visibility')\gexec

\connect nexus_relational
CREATE EXTENSION IF NOT EXISTS vector;
