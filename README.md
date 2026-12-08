# DUROZEN ACCOUNTS (Accounts_Software)

## Environment configuration

Copy the root `.env.example` to `.env` and set the local database credentials,
existing JWT secret, employee encryption key, and deployment backup path. Both
the frontend and backend load this single repository-root `.env`; do not create
application-local `.env` files. Only `NEXT_PUBLIC_*` settings are used by
browser code.
