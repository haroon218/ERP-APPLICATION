# ERP web

The Angular 20 web app of the ERP (internal staff screens, POS and mobile warehouse). The API lives in
the backend repository (`ERP-APPLICATION-BACKEND`).

## Deploy to Vercel

`vercel.json` builds the app (`npm ci`, `npm run build`, output `dist/erp-web/browser`) and proxies
every `/api/*` request to the API on Render:

```json
{ "source": "/api/:path*", "destination": "https://erp-application-backend-7vog.onrender.com/api/:path*" }
```

1. Deploy the API first (backend repository, `DEPLOY.md`) and note its URL.
2. If the URL is not `https://erp-application-backend-7vog.onrender.com`, change that `destination` and push.
3. On Vercel: **Add New** → **Project** → import this repository → **Deploy**. No environment variables
   are needed: the browser only talks to Vercel, so no CORS setup is needed either.
4. Sign in with company account `main` and the `ERP_ADMIN_EMAIL` / `ERP_ADMIN_PASSWORD` set on Render.

For local development, `npm start` proxies `/api` to `http://localhost:8080` (`proxy.conf.json`).

## Angular CLI

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 20.2.1.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Karma](https://karma-runner.github.io) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
