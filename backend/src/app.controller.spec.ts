import { describe, expect, it } from 'vitest';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  it('should return health status', () => {
    const appController = new AppController(new AppService());
    expect(appController.getHello()).toBeDefined();
  });
});
