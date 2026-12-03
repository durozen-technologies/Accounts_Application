
import 'dotenv/config';
import { DataSource } from 'typeorm';

const dataSource = new DataSource({
  type: 'postgres',

  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  username: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'Account_db',

  entities: [__dirname + '/../modules/**/*.entity{.ts,.js}'],

  migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}'],

  migrationsTableName: 'typeorm_migrations',

  synchronize: false,
  migrationsRun: false,

  logging: true,
});

export default dataSource;



// import 'dotenv/config';
// import { DataSource } from 'typeorm';

// const dataSource = new DataSource({
//   type: 'postgres',

//   host: process.env.DB_HOST || 'localhost',
//   port: Number(process.env.DB_PORT) || 5432,
//   username: process.env.DB_USER || 'postgres',
//   password: process.env.DB_PASSWORD || '',
//   database: process.env.DB_NAME || 'Account_db',

//   ssl:
//     process.env.DB_SSL === 'true'
//       ? { rejectUnauthorized: true }
//       : false,

//   entities: [__dirname + '/../modules/**/*.entity{.ts,.js}'],

//   migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}'],

//   migrationsTableName: 'typeorm_migrations',

//   synchronize: false,
//   migrationsRun: false,

//   logging: true,
// });

// export default dataSource;
