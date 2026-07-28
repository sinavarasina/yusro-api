SHELL := /bin/sh
.DEFAULT_GOAL := help

COMPOSE ?= podman compose -f compose.dev.yml
SERVICE ?= api
LAN_IP ?=
ADMIN_EMAIL ?= admin@yusro.local
ADMIN_NAME ?= Yusro Administrator
ADMIN_PASSWORD ?=
XLSX ?=
AUDIO_ZIP ?=

.PHONY: help install format lint typecheck test integration build quality audit \
	up lan down restart restart-lan reset ps logs env health s3-health shell \
	migrate bootstrap seed seed-apply maintenance

help:
	@printf '%s\n' \
		'YUSRO API commands' \
		'' \
		'  make install                 Install locked dependencies' \
		'  make quality                 Run the full quality gate' \
		'  make audit                   Audit all and production dependencies' \
		'  make up                      Start the local stack' \
		'  make lan                     Start the stack for a physical device' \
		'  make lan LAN_IP=192.168.1.20 Use an explicit LAN address' \
		'  make down                    Stop the stack' \
		'  make reset                   Recreate the stack and delete local data' \
		'  make ps                      Show container status' \
		'  make logs                    Follow API logs' \
		'  make env                     Show API and S3 endpoint configuration' \
		'  make health                  Check the API health endpoint' \
		'  make s3-health               Check the MinIO health endpoint' \
		'  make shell                   Open a shell in the API container' \
		'  make migrate                 Run database migrations' \
		'  make bootstrap ADMIN_PASSWORD=...  Create the first administrator' \
		'  make seed XLSX=... AUDIO_ZIP=...   Validate seed inputs' \
		'  make seed-apply XLSX=... AUDIO_ZIP=...  Apply seed data' \
		'  make maintenance             Run maintenance tasks'

install:
	npm ci

format:
	npm run format

lint:
	npm run lint

typecheck:
	npm run typecheck

test:
	npm run test:coverage

integration:
	npm run test:integration

build:
	npm run build

quality:
	npm run quality

audit:
	npm audit --audit-level=moderate
	npm audit --omit=dev --audit-level=high

up:
	$(COMPOSE) up -d --build

lan:
	@LAN_IP="$(LAN_IP)" npm run dev:lan -- --build -d

down:
	$(COMPOSE) down

restart:
	$(MAKE) down
	$(MAKE) up

restart-lan:
	$(MAKE) down
	$(MAKE) lan LAN_IP="$(LAN_IP)"

reset:
	$(COMPOSE) down -v
	$(COMPOSE) up -d --build

ps:
	$(COMPOSE) ps

logs:
	$(COMPOSE) logs -f $(SERVICE)

env:
	$(COMPOSE) exec api sh -lc 'printf "APP_ORIGIN=%s\n" "$$APP_ORIGIN"; printf "S3_ENDPOINT=%s\n" "$$S3_ENDPOINT"; printf "S3_PUBLIC_BASE_URL=%s\n" "$$S3_PUBLIC_BASE_URL"; printf "S3_CLIENT_BASE_URL=%s\n" "$$S3_CLIENT_BASE_URL"'

health:
	curl -fsS http://localhost:8787/health
	@printf '\n'

s3-health:
	curl -fsS http://localhost:9000/minio/health/live
	@printf '\n'

shell:
	$(COMPOSE) exec $(SERVICE) sh

migrate:
	$(COMPOSE) exec api npm run db:migrate

bootstrap:
	@test -n "$(ADMIN_PASSWORD)" || { echo 'ADMIN_PASSWORD is required.' >&2; exit 2; }
	$(COMPOSE) exec \
		-e BOOTSTRAP_ADMIN_EMAIL="$(ADMIN_EMAIL)" \
		-e BOOTSTRAP_ADMIN_PASSWORD="$(ADMIN_PASSWORD)" \
		-e BOOTSTRAP_ADMIN_NAME="$(ADMIN_NAME)" \
		api npm run admin:bootstrap

seed:
	@test -n "$(XLSX)" || { echo 'XLSX is required.' >&2; exit 2; }
	@test -n "$(AUDIO_ZIP)" || { echo 'AUDIO_ZIP is required.' >&2; exit 2; }
	$(COMPOSE) exec api npm run seed:yusro -- \
		--xlsx "$(XLSX)" \
		--audio-zip "$(AUDIO_ZIP)"

seed-apply:
	@test -n "$(XLSX)" || { echo 'XLSX is required.' >&2; exit 2; }
	@test -n "$(AUDIO_ZIP)" || { echo 'AUDIO_ZIP is required.' >&2; exit 2; }
	$(COMPOSE) exec api npm run seed:yusro -- \
		--xlsx "$(XLSX)" \
		--audio-zip "$(AUDIO_ZIP)" \
		--apply

maintenance:
	$(COMPOSE) exec api npm run maintenance
