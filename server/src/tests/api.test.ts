import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';

const app = createApp();

async function loginAs(identifier: string, password = 'Password@123') {
  const res = await request(app).post('/api/auth/login').send({ identifier, password });
  expect(res.status).toBe(200);
  return res.body as { token: string; user: { id: string; roleType: string; studentProfile?: { id: string } } };
}

describe('Lakshya Academy End-to-End API Integration', () => {
  let superToken = '';
  let puneAdminToken = '';
  let teacherToken = '';
  let studentToken = '';
  let parentToken = '';

  beforeAll(async () => {
    const [sa, ba, tc, st, pr] = await Promise.all([
      loginAs('arjun.mehta@lakshyaacademy.edu.in'),
      loginAs('priya.deshmukh@lakshyaacademy.edu.in'),
      loginAs('rohit.sharma@lakshyaacademy.edu.in'),
      loginAs('aarav.kulkarni@student.lakshya.edu.in'),
      loginAs('rajesh.kulkarni@gmail.com'),
    ]);
    superToken = sa.token;
    puneAdminToken = ba.token;
    teacherToken = tc.token;
    studentToken = st.token;
    parentToken = pr.token;
  });

  it('returns healthy status with verified database connectivity', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
  });

  it('handles CORS preflight and rejects invalid credentials cleanly', async () => {
    const preflight = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const badEmail = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'unknown@lakshyaacademy.edu.in', password: 'Password@123' });
    expect(badEmail.status).toBe(401);

    const badPass = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'priya.deshmukh@lakshyaacademy.edu.in', password: 'WrongPassword!' });
    expect(badPass.status).toBe(401);
  });

  it('returns live Super Admin dashboard metrics and charts from database', async () => {
    const res = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);

    expect(res.status).toBe(200);
    expect(res.body.kpis.totalStudents).toBeGreaterThanOrEqual(13);
    expect(res.body.kpis.totalBranches).toBe(3);
    expect(res.body.kpis.totalFeeCollection).toBeGreaterThan(0);
    expect(res.body.charts.branchCollection.length).toBe(3);
  });

  it('enforces strict role-based & branch-level isolation', async () => {
    // Student cannot access admin dashboard or branch management
    const stAdmin = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stAdmin.status).toBe(403);

    // Branch Admin cannot create a new branch (Super Admin only)
    const baBranch = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${puneAdminToken}`)
      .send({
        code: 'TEST-99',
        name: 'Unauthorized Branch',
        address: 'Addr',
        city: 'Pune',
        state: 'MH',
        pincode: '411001',
        phone: '9999999999',
        email: 'x@y.com',
      });
    expect(baBranch.status).toBe(403);

    // Teacher cannot access financial payments ledger
    const tcPay = await request(app)
      .get('/api/payments')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(tcPay.status).toBe(403);

    // Parent can view linked children (Aarav & Diya)
    const prDash = await request(app)
      .get('/api/dashboard/parent')
      .set('Authorization', `Bearer ${parentToken}`);
    expect(prDash.status).toBe(200);
    expect(prDash.body.children.length).toBe(2);
  });

  it('supports student creation/update, fee assignment, cash payment recording, and payment history', async () => {
    const branchesRes = await request(app)
      .get('/api/branches')
      .set('Authorization', `Bearer ${superToken}`);
    const coursesRes = await request(app)
      .get('/api/academics/courses')
      .set('Authorization', `Bearer ${superToken}`);
    const classesRes = await request(app)
      .get('/api/academics/classes')
      .set('Authorization', `Bearer ${superToken}`);
    const batchesRes = await request(app)
      .get('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`);

    const branchId = branchesRes.body[0].id;
    const courseId = coursesRes.body[0].id;
    const classId = classesRes.body.find((c: { branchId: string }) => c.branchId === branchId).id;
    const batchId = batchesRes.body.find((b: { branchId: string }) => b.branchId === branchId).id;

    // 1. Add student
    const uniq = Date.now();
    const createSt = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        fullName: 'Prod Verification Student',
        gender: 'MALE',
        mobile: `9899${String(uniq).slice(-6)}`,
        email: `prod.verify.${uniq}@student.lakshya.edu.in`,
        branchId,
        courseId,
        classId,
        batchId,
        totalCourseFees: 80000,
        discount: 5000,
        feeFrequency: 'QUARTERLY',
        parentName: 'Parent Verify',
        parentMobile: `9888${String(uniq).slice(-6)}`,
      });
    expect(createSt.status).toBe(201);
    expect(createSt.body.temporaryPassword).toBeTruthy();
    const studentId = createSt.body.id;

    // 2. Update student
    const updSt = await request(app)
      .put(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: 'FC Road, Pune' });
    expect(updSt.status).toBe(200);
    expect(updSt.body.address).toBe('FC Road, Pune');

    // 3. Create additional fee record
    const feeRes = await request(app)
      .post('/api/fees/assignments')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId,
        title: 'Examination & Lab Fee',
        feeType: 'EXAMINATION',
        frequency: 'ONE_TIME',
        baseAmount: 5000,
        dueDate: '2026-12-30',
      });
    expect(feeRes.status).toBe(201);
    expect(Number(feeRes.body.remainingAmount)).toBe(5000);

    // 4. Record CASH payment & verify payment history + receipt
    const payRes = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId,
        feeAssignmentId: feeRes.body.id,
        amount: 2500,
        paymentMethod: 'CASH',
        referenceNumber: `CASH-TEST-${uniq}`,
      });
    expect(payRes.status).toBe(201);
    expect(payRes.body.receipt.receiptNumber).toMatch(
      /^LA(?:-[A-Z0-9]+-\d{2}-\d{2}-|\/\d{4}-\d{2}\/)\d{4,}$/
    );

    const historyRes = await request(app)
      .get(`/api/payments?studentId=${studentId}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.length).toBeGreaterThanOrEqual(1);
  });
});
