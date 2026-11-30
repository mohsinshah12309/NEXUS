.PHONY: dev infra infra-llm down logs test verify-db

infra:
	docker compose up -d --wait

infra-llm:
	docker compose --profile llm up -d --wait

dev: infra
	npm run dev

down:
	docker compose down

logs:
	docker compose logs -f

test:
	npm test

verify-db:
	npx tsx scripts/verify-postgres.ts
	npx tsx scripts/verify-mongo.ts
