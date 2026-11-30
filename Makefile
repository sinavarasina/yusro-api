SHELL := /bin/sh
.DEFAULT_GOAL := help

CONTAINER_ENGINE ?= $(or $(ENGINE),$(shell if podman info >/dev/null 2>&1 && [ -S /run/user/$$(id -u)/podman/podman.sock -o -S /run/podman/podman.sock ]; then echo podman; elif docker info >/dev/null 2>&1; then echo docker; else echo podman; fi))
COMPOSE ?= $(CONTAINER_ENGINE) compose -f compose.dev.yml
SERVICE ?= api
LAN_IP ?=
ADMIN_EMAIL ?= admin@yusro.local
ADMIN_NAME ?= Yusro Administrator
ADMIN_PASSWORD ?=
MODEL_CATALOG ?= model-catalog.json
MODEL_PLATFORM ?= android
MODEL_ACTIVE ?= true
MODEL_MIN_APP_VERSION ?=
XLSX ?=
AUDIO_ZIP ?=

.PHONY: help install format lint typecheck test integration build quality audit \
	up lan down restart restart-lan reset ps logs env health s3-health shell \
	migrate bootstrap bootstrap-model bootstrap-all seed seed-apply maintenance

help:
	@printf '%s\n' \
		'YUSRO API commands' \
		'' \
		'Configuration:' \
		'  CONTAINER_ENGINE=podman|docker Container engine (default: podman, alias: ENGINE)' \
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
		'  make s3-health               Check the RustFS health endpoint' \
		'  make shell                   Open a shell in the API container' \
		'  make migrate                 Run database migrations' \
		'  make bootstrap ADMIN_PASSWORD=...  Bootstrap admin + default NLP model' \
		'  make bootstrap-model MODEL_CATALOG=...  Register model (relative or absolute path)' \
		'  make bootstrap-all ADMIN_PASSWORD=...  Alias for bootstrap' \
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
	@CONTAINER_ENGINE="$(CONTAINER_ENGINE)" LAN_IP="$(LAN_IP)" npm run dev:lan -- --build -d

down:
	$(COMPOSE) down

restart:
	$(MAKE) down CONTAINER_ENGINE="$(CONTAINER_ENGINE)"
	$(MAKE) up CONTAINER_ENGINE="$(CONTAINER_ENGINE)"

restart-lan:
	$(MAKE) down CONTAINER_ENGINE="$(CONTAINER_ENGINE)"
	$(MAKE) lan CONTAINER_ENGINE="$(CONTAINER_ENGINE)" LAN_IP="$(LAN_IP)"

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
	curl -fsS http://localhost:9000/health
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
	$(MAKE) bootstrap-model \
		CONTAINER_ENGINE="$(CONTAINER_ENGINE)" \
		MODEL_CATALOG="$(MODEL_CATALOG)" \
		MODEL_PLATFORM="$(MODEL_PLATFORM)" \
		MODEL_ACTIVE="$(MODEL_ACTIVE)" \
		MODEL_MIN_APP_VERSION="$(MODEL_MIN_APP_VERSION)"

bootstrap-model:
	@test -f "$(MODEL_CATALOG)" || { echo "Model catalog not found: $(MODEL_CATALOG)" >&2; exit 2; }
	@_catalog="$(MODEL_CATALOG)"; \
	case "$$_catalog" in \
	  /*) \
	    _container_path="/run/model-catalog.json"; \
	    $(CONTAINER_ENGINE) compose -f compose.dev.yml run --rm --no-deps \
	      -v "$$_catalog:$$_container_path:ro" \
	      -e MODEL_CATALOG="$$_container_path" \
	      -e MODEL_PLATFORM="$(MODEL_PLATFORM)" \
	      -e MODEL_ACTIVE="$(MODEL_ACTIVE)" \
	      -e MODEL_MIN_APP_VERSION="$(MODEL_MIN_APP_VERSION)" \
	      api npm run model:bootstrap ;; \
	  *) \
	    $(CONTAINER_ENGINE) compose -f compose.dev.yml exec \
	      -e MODEL_CATALOG="/workspace/$$_catalog" \
	      -e MODEL_PLATFORM="$(MODEL_PLATFORM)" \
	      -e MODEL_ACTIVE="$(MODEL_ACTIVE)" \
	      -e MODEL_MIN_APP_VERSION="$(MODEL_MIN_APP_VERSION)" \
	      api npm run model:bootstrap ;; \
	esac

bootstrap-all: bootstrap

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
