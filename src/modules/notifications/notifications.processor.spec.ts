import { Job } from 'bullmq';
import { NotificationJobData, NotificationsService } from './notifications.service';
import { NotificationsProcessor } from './notifications.processor';

describe('NotificationsProcessor', () => {
  const createProcessor = () => {
    const deliver = jest.fn().mockResolvedValue({
      notificationId: 'notification-1',
      delivery: 'DELIVERED',
      status: 'SENT',
    });
    const markDeliveryFailed = jest.fn().mockResolvedValue(undefined);
    const service = { deliver, markDeliveryFailed } as unknown as NotificationsService;
    return { processor: new NotificationsProcessor(service), deliver, markDeliveryFailed };
  };

  it('delegates delivery to the notifications service', async () => {
    const { processor, deliver } = createProcessor();
    const job = {
      id: 'job-1',
      data: { notificationId: 'notification-1' },
      opts: { attempts: 3 },
      attemptsMade: 1,
    } as unknown as Job<NotificationJobData>;

    await expect(processor.process(job)).resolves.toEqual({
      notificationId: 'notification-1',
      delivery: 'DELIVERED',
      status: 'SENT',
    });
    expect(deliver).toHaveBeenCalledWith('notification-1');
  });

  it('marks notification delivery failed only after the final attempt', async () => {
    const { processor, markDeliveryFailed } = createProcessor();
    const nonFinalJob = {
      id: 'job-1',
      data: { notificationId: 'notification-1' },
      opts: { attempts: 3 },
      attemptsMade: 1,
    } as unknown as Job<NotificationJobData>;
    const finalJob = {
      ...nonFinalJob,
      attemptsMade: 3,
    } as unknown as Job<NotificationJobData>;

    await processor.onFailed(nonFinalJob, new Error('transient'));
    expect(markDeliveryFailed).not.toHaveBeenCalled();

    await processor.onFailed(finalJob, new Error('permanent'));
    expect(markDeliveryFailed).toHaveBeenCalledWith('notification-1', 'permanent');
  });
});
