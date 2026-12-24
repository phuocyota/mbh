import { SocketGateway } from './socket.gateway';

const connect = (userType: string) => {
  const gateway = new SocketGateway(
    {} as any,
    {
      verify: () => ({ userId: 'u', userType, branchId: 'b1' }),
    } as any,
  );
  const client: any = {
    handshake: { auth: { token: 'test' }, headers: {} },
    data: {},
    join: jest.fn(),
    disconnect: jest.fn(),
  };
  gateway.handleConnection(client);
  return { gateway, client };
};

describe('Student socket role scope', () => {
  it('never joins any room', () => {
    const { gateway, client } = connect('STUDENT');

    expect(
      gateway.handleJoinOrders(client, { branchId: 'b1', orderId: 'o1' }),
    ).toEqual({ ok: false, error: 'STUDENT_ORDERS_FORBIDDEN' });
    expect(gateway.handleJoinDashboard(client, { branchId: 'b1' })).toEqual({
      ok: false,
      error: 'STUDENT_DASHBOARD_FORBIDDEN',
    });
    expect(client.join).not.toHaveBeenCalled();
  });

  it('keeps cashiers in the order rooms', () => {
    const { client } = connect('CASHIER');
    expect(client.join.mock.calls).toEqual([
      ['kitchen:branch:b1'],
      ['orders:all'],
      ['dashboard'],
    ]);
  });
});
