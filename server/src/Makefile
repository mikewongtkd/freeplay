.PHONY: build management pssel run stop update-request test
.DEFAULT_GOAL := run

# Build the FreePlay ingestion server and all FreePlay services. Skips the build if the node_modules/update file exists, which indicates that the dependencies are already installed.
build:
	@if [ ! -f "node_modules/update" ]; then \
		npm install; \
		rm -f node_modules/update; \
	fi

# Network management service is started in the background to handle requests from the server.
management:
	@echo "Running the FreePlay Network Management server..."
	npm run management &

management-stop:
	@echo "Stopping the FreePlay Network Management server..."
	@pkill -f management/worker.js
	@pkill -f management

pssel:
	@echo "Running the FreePlay PSSEL server..."
	npm run pssel &

pssel-stop:
	@echo "Stopping the FreePlay PSSEL server..."
	@pkill -f pssel/worker.js
	@pkill -f pssel

# Run the FreePlay ingestion server and all FreePlay services in the background. This is the default target.
run: build management pssel
	npm start &
	apachectl graceful

# Stop the FreePlay ingestion server and all FreePlay services.
stop: pssel-stop management-stop
	@echo "Stopping FreePlay services..."
	@pkill -f freeplay.js

test:
	@echo "Running server in test mode..."
	FREEPLAY_TEST_MODE=1 npm start

# Update request target creates a file node_modules/update to indicate that the dependencies need to be updated. This is used by the build target to determine whether to run npm install or not.
update-request:
	touch node_modules/update
