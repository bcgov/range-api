#!make
# ------------------------------------------------------------------------------
# Makefile -- HA Flight Ops
# ------------------------------------------------------------------------------

include .env

export $(shell sed 's/=.*//' .env)
export GIT_LOCAL_BRANCH?=$(shell git rev-parse --abbrev-ref HEAD)
export DEPLOY_DATE?=$(shell date '+%Y%m%d%H%M')

define deployTag
"${PROJECT}-${GIT_LOCAL_BRANCH}-${DEPLOY_DATE}"
endef

ifndef PROJECT
$(error The PROJECT variable is missing.)
endif

ifndef ENVIRONMENT
$(error The ENVIRONMENT variable is missing.)
endif



#ifndef BUILD_TARGET
#$(error The BUILD_TARGET variable is missing.)
#endif

DIR := ${CURDIR}

# Compose v2 plugin by default. Override for podman, e.g. `make local-test COMPOSE="podman compose"`.
COMPOSE ?= docker compose

all 		: help
.DEFAULT 	: help
.PHONY	    : local database close-local clean-local close-production  print-status

# ------------------------------------------------------------------------------
# Task Aliases
# ------------------------------------------------------------------------------

local:      |  print-status  build-local run-local         ## Task-Alias -- Run the steps for a local-build.
local-setup: | print-status build-local run-db seed-local close-db
local-debug: | print-status build-local run-debug
local-test-setup: print-status build-local-test run-db-test seed-local-test close-db-test
local-test: | print-status test-local
local-test-watch: | print-status test-local-watch 

e2e-setup: | print-status build-e2e run-db-e2e seed-e2e close-db-e2e

# ------------------------------------------------------------------------------
# Status Output
# ------------------------------------------------------------------------------

print-status:
	@echo " +---------------------------------------------------------+ "
	@echo " | Current Settings                                        | "
	@echo " +---------------------------------------------------------+ "
	@echo " | PROJECT:      $(PROJECT) "
	@echo " | BRANCH:       $(GIT_LOCAL_BRANCH) "
	@echo " +---------------------------------------------------------+ "
	@echo " | BUILD_TARGET: $(BUILD_TARGET) "
	@echo " +---------------------------------------------------------+ "
	@echo " | Compose Config Output "
	@echo " +---------------------------------------------------------+ "


# ------------------------------------------------------------------------------
# Development Commands
# ------------------------------------------------------------------------------

local-env:
	@echo "+\n++ Preparing project for local development ...\n+"

build-local: ## -- Target : Builds the local development containers.
	@echo "+\n++ Make: Building local Docker image ...\n+"
	@$(COMPOSE) -f docker-compose.yml build 

setup-local: ## -- Target : Prepares the environment variables for local development.
	@echo "+\n++ Make: Preparing project for local development ...\n+"
	@cp .config/.env.dev .env

run-local: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Running locally ...\n+"
	@$(COMPOSE) -f docker-compose.yml up -d

run-debug: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Running locally for debugging...\n+"
	@$(COMPOSE) -f docker-compose.yml up

run-db: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Running db locally...\n+"
	@$(COMPOSE) -f docker-compose.yml up -d db

close-db: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Closing local db...\n+"
	@$(COMPOSE) -f docker-compose.yml stop db

close-db-test: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Closing local db for test...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test stop db

run-db-test: ## -- Target : Runs the local development containers.
	@echo "+\n++ Make: Running db for test locally...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test up -d db minio minio-nginx

close-local: ## -- Target : Closes the local development containers.
	@echo "+\n++ Make: Closing local container ...\n+"
	@$(COMPOSE) -f docker-compose.yml down

clean-local: ## -- Target : Closes and clean local development containers.
	@echo "+\n++ Make: Closing and cleaning local container ...\n+"
	@$(COMPOSE) -f docker-compose.yml down -v
	@rm -rf ./_app_data

seed-local:
	@echo "+\n++ Make: Seeding local database ...\n+"
	@$(COMPOSE) -f docker-compose.yml run range_api npm run initialize_docker 

seed-local-test:
	@echo "+\n++ Make: Seeding local test database ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test run range_api npm run initialize_docker 

test-local-d: ## -- .
	@echo "+\n++ Make: Running unit test ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test up -d

test-local: ## -- .
	@echo "+\n++ Make: Running unit test ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test run --rm range_api npm run test -- --forceExit

test-local-watch: ## -- .
	@echo "+\n++ Make: Running unit test ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test run --rm range_api npm run test:watch

build-local-test: ## -- Target : Builds the local development containers.
	@echo "+\n++ Make: Building local Docker image ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml build

close-local-test: ## -- Target : Closes the local development containers.
	@echo "+\n++ Make: Closing local test container ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test down

clean-local-test: ## -- Target : Closes and clean local development containers.
	@echo "+\n++ Make: Closing and cleaning test local container ...\n+"
	@$(COMPOSE) -f test.docker-compose.yml -p myra-test down -v

# E2E tests
run-e2e:
	@$(COMPOSE) -f e2e.docker-compose.yml -p myra-e2e up -d

build-e2e:
	@$(COMPOSE) -f e2e.docker-compose.yml -p myra-e2e build

run-db-e2e:
	@$(COMPOSE) -f e2e.docker-compose.yml -p myra-e2e up -d db

seed-e2e:
	@$(COMPOSE) -f e2e.docker-compose.yml -p myra-e2e run range_api npm run initialize_docker 

close-db-e2e:
	@$(COMPOSE) -f e2e.docker-compose.yml -p myra-e2e stop db

# ------------------------------------------------------------------------------
# Helper Commands
# ------------------------------------------------------------------------------
	
database: ## <Helper> :: Executes into database container.
	@echo "Make: Shelling into local database container ..."
	@$(COMPOSE) -f docker-compose.yml exec db psql -U $(POSTGRESQL_USER) -W $(POSTGRESQL_DATABASE)

database-test: ## <Helper> :: Executes into the test database container.
	@echo "Make: Shelling into local database container ..."
	@$(COMPOSE) -f docker-compose.yml -p myra-test exec db psql -U $(POSTGRESQL_USER) -W $(POSTGRESQL_DATABASE_TEST)

workspace: ## <Workspcae> :: Excute into API container
	@echo "Make: Shelling into local api container ..."
	@$(COMPOSE) -f docker-compose.yml exec range_api bash

help:  ## ** Display this help screen.
	@grep -h -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-30s\033[0m %s\n", $$1, $$2}'
