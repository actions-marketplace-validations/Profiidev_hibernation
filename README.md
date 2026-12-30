# Hibernation

Hibernation is a self-hosted [Nix](https://nixos.org/) binary cache.

## Installation

### Docker

```bash
docker run \
  -p 8000:8000 \
  --name hibernation \
  -v hibernation_data:/data \
  ghcr.io/profiidev/hibernation/hibernation:latest
```

### Docker Compose

```yaml
services:
  hibernation:
    image: ghcr.io/profiidev/hibernation/hibernation:latest
    ports:
      - '8000:8000'
    volumes:
      - hibernation_data:/data
volumes:
  hibernation_data:
```

### Configuration

The critical configuration is done via environment variables everything else via the UI:

| Variable               | Description                                                                                              | Default                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| DB_URL                 | PostgreSQL or SQLite connection URL                                                                      | sqlite:/data/hibernation.db?mode=rwc |
| DATABASE_LOGGING       | Enable SQL query logging                                                                                 | false                                |
| STORAGE_PATH           | Directory for storing Nix store paths localy (only used when not using S3)                               | /data/storage                        |
| S3_HOST                | S3-compatible storage host URL (e.g., MinIO)                                                             | -                                    |
| S3_ACCESS_KEY          | Access key for S3 storage                                                                                | -                                    |
| S3_SECRET_KEY          | Secret key for S3 storage                                                                                | -                                    |
| S3_REGION              | Region for S3 storage                                                                                    | -                                    |
| S3_BUCKET              | Bucket name for S3 storage                                                                               | -                                    |
| S3_FORCE_PATH_STYLE    | Whether to use path-style URLs for S3 (required for MinIO)                                               | false                                |
| SITE_URL               | The URL where the app is hosted. Important for Email links and Oidc.                                     | http://localhost:8000                |
| VIRTUAL_HOST_ROUTING   | Whether to use virtual host routing for nix cache api                                                    | false                                |
| LOG_LEVEL              | Log level for the backend (e.g., info, debug)                                                            | info                                 |
| METRICS_ENABLED        | Whether to enable Prometheus metrics                                                                     | false                                |
| METRICS_NAME           | The name to use as the app label in Prometheus metrics                                                   | hibernation                          |
| METRICS_PORT           | Use different port for metrics                                                                           | -                                    |
| PORT                   | Port for the backend server to listen on                                                                 | 8000                                 |
| MAX_CONCURRENT_UPLOADS | Maximum number of NAR uploads processed at once, more uploads wait for a free slot (bounds memory usage) | 8                                    |

See `backend/src/config.rs` for all non-standard configuration options.

## CLI Usage

The CLI tool allows you to interact with the Hibernation server, primarily for authenticating and pushing Nix store paths.

You can install it from the binaries published to GitHub Releases, using Cargo:

```bash
cargo install --git https://github.com/ProfiiDev/hibernation hibernation
```

Or in you nix config:

```nix
{
  inputs = {
    ...
    hibernation.url = "github:profiidev/hibernation/latest";
  }
  ...
}
```

```nix
{ inputs, pkgs, ... }:
{
  environment.systemPackages = with pkgs; [
    inputs.hibernation.packages.${stdenv.hostPlatform.system}.default
  ];
}
```

### Pushing Nix Store Paths

1. To push a Nix store path to the Hibernation server you first need a signing key pair. You can generate a new secret key using the following command:

   ```bash
   nix key generate-secret --key-name <key-name> > secret.key
   ```

2. Create a public key from the secret key:

   ```bash
   nix key convert-secret-to-public < secret.key > public.key
   ```

3. Create a Cache in your Hibernation instance using the public key.

4. Use the following command from the cli to push paths (in a terminal everything missing is asked
   for, the cache and paths included; the login code can be pasted while the CLI waits for the browser):
   ```bash
   hibernation push <cache-name> /nix/store/your-store-path
   ```

### Github Actions

You can also use the CLI in a Github Action to push build artifacts from your CI runs to your Hibernation instance. Here's an example of how to set this up:

```yaml
name: Build and Push to Hibernation

on:
  push:
    branches:
      - main

jobs:
  build-and-push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: cachix/install-nix-action@v31

      - name: Install Hibernation CLI
        uses: profiidev/hibernation@v0
        with:
          url: ${{ secrets.HIBERNATION_URL }}
          token: ${{ secrets.HIBERNATION_TOKEN }}
          signing-key: ${{ secrets.HIBERNATION_SIGNING_KEY }}

      - name: Build Path
        run: nix build . --print-out-paths --accept-flake-config

      - name: Cache Results
        run: |
          RESULT_PATH=$(readlink result)
          hibernation push <cache-name> $RESULT_PATH
```

### Restricted Tokens

A token can be restricted to specific caches on its settings page. Each cache rule allows any of `pull`, `push` and `delete`, and can limit the store paths with regexes. The regexes match the part of a store path after the hash, e.g. `myapp-1.0` for `/nix/store/<hash>-myapp-1.0`. A path is allowed if it matches any include pattern (or there are none) and no exclude pattern. Patterns are unanchored, so use `^` and `$` to match the whole name, and they are ASCII only (`\w` means `[0-9A-Za-z_]`). Each list takes up to 20 patterns of up to 200 characters; lookaround and patterns that would compile to a very large automaton are rejected. The settings page has a tester to check patterns against example names and the paths already in the cache.

This lets several CI pipelines share one cache while each one can only touch its own paths. When pushing, paths the token may not push (e.g. dependencies) are skipped with a warning. Pass `--fail-on-denied` to fail instead. Delete paths with `hibernation delete <cache-name> <paths...>`.

Rules limit what a token can push and delete directly, but a cache's quota is shared. When a push needs more space than is left, the oldest or least used paths are evicted according to the cache's eviction policy, no matter which token pushed them. A token that may only push can therefore still cause other tokens' paths to be evicted. Give each pipeline its own cache if that is not acceptable. Pull rules only apply to private caches, public caches stay readable by everyone.

## Deployment

### Prerequisites

- [Docker](https://www.docker.com/)

### Components

The project consists of three main components:

- **Backend (`backend/`)**: Written in Rust using `axum`. It handles API requests, database interactions via `sea-orm`, and file storage.
- **Frontend (`frontend/`)**: A SvelteKit application providing a user-friendly interface.
- **CLI (`cli/`)**: A Rust-based command-line tool (`hibernation`) for interacting with the backend.
- **Shared (`shared/`)**: Contains shared types and utilities used by both the backend and CLI.

### Running with Docker Compose

The easiest way to run Hibernation is using Docker Compose. This will start the backend, frontend, and a PostgreSQL database.

```bash
docker compose up -d
```

Once running, the services will be available at:

- **Frontend**: `http://localhost:5173`
- **Backend**: `http://localhost:5173/api`
- **PostgreSQL**: `localhost:9301`

## TODO

- add overview page in frontend
- nix store watch mode in cli + auto push + example in cache page
- cli paths from stdin
