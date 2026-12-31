# Tích hợp máy bán hàng: quẹt thẻ trừ tiền

**Phiên bản:** 1.0 (31/12/2026)
**Base URL:** `https://be.kidocanteen.kidoedu.vn/api`

| Phần | Dành cho |
|---|---|
| A. Thanh toán bằng thẻ | Ứng dụng trên máy bán hàng |
| B. Khai báo khóa máy | Trang admin |
| C. Đăng ký thẻ | Trang admin |

## Luồng chung

1. Admin thêm máy và khai báo khóa máy (phần B).
2. Kỹ thuật viên nhập **mã máy** và **khóa máy** vào ứng dụng trên máy, một lần khi lắp đặt.
3. Admin liên kết thẻ với khách hàng (phần C). Thẻ chưa liên kết thì không thanh toán được.
4. Học sinh chọn hàng rồi quẹt thẻ. Máy gửi mã thẻ và số tiền (phần A).
5. Server trả `paid: true` thì máy nhả hàng, `paid: false` thì không.

## A. Ứng dụng trên máy bán hàng

### `POST /vending/payments`

Không cần đăng nhập, không dùng `Authorization`.

**Header**

| Header | Mô tả |
|---|---|
| `Content-Type` | `application/json` |
| `X-Machine-Code` | Mã máy, ví dụ `VM001` |
| `X-Machine-Secret` | Khóa máy do admin cấp |

**Body** (cả ba trường đều bắt buộc)

| Trường | Kiểu | Mô tả |
|---|---|---|
| `cardId` | string, tối đa 64 ký tự | Mã đọc từ thẻ. Gửi dạng **chuỗi**, giữ số 0 ở đầu |
| `amount` | số nguyên, 1 đến 100000 | Tổng tiền, đơn vị VND |
| `requestId` | string, tối đa 64 ký tự | Mã riêng của lần mua, nên dùng UUID |

```json
{ "cardId": "0012345678", "amount": 10000, "requestId": "5f0c7c1e-3a0b-4a55-9d0e-0d3f5a2b7c11" }
```

**Đã thanh toán** (HTTP 200)

```json
{ "success": true, "message": "Thành công", "data": { "paid": true } }
```

**Chưa thanh toán** (HTTP 200)

```json
{ "success": true, "message": "Thành công", "data": { "paid": false } }
```

> **Chỉ nhả hàng khi `data.paid === true`.** `success: true` và HTTP 200 chỉ có nghĩa là server đã xử lý xong, không có nghĩa là đã trừ tiền.

`paid: false` gồm các trường hợp: thẻ chưa liên kết, bị khóa hoặc hết hạn; không đủ số dư; ví bị khóa; vượt hạn mức phụ huynh đặt; khách hàng ngừng hoạt động hoặc khác chi nhánh với máy. API không trả lý do, nên màn hình chỉ cần báo "Thanh toán không thành công".

### Quy tắc `requestId`

- Mỗi lần mua mới tạo một `requestId` mới, kể cả khi học sinh quẹt lại sau `paid: false`.
- Gửi lại vì mất mạng hoặc quá thời gian chờ thì **giữ nguyên** `requestId`, `cardId` và `amount`. Server trả lại kết quả cũ và không trừ tiền lần hai.

### Khi không nhận được phản hồi

Tiền có thể đã bị trừ, vì vậy:

1. Không nhả hàng và không tạo `requestId` mới.
2. Gửi lại đúng request cũ, ví dụ mỗi 3 giây, đến khi có kết quả.
3. Nếu vẫn không được: lưu request lại trên máy, báo học sinh gặp nhân viên, và gửi lại khi có mạng để biết đã trừ tiền hay chưa.

### Lỗi

Lỗi không có trường `success`. **Mọi lỗi đều không được nhả hàng.**

```json
{
  "statusCode": 401,
  "message": "Sai mã máy hoặc khóa máy",
  "error": "Unauthorized",
  "timestamp": "2026-12-31T02:29:21.269Z",
  "path": "/vending/payments",
  "method": "POST"
}
```

| HTTP | Ý nghĩa | Máy cần làm |
|---|---|---|
| 400 | Thiếu trường hoặc sai kiểu, `amount` ngoài khoảng cho phép | Sửa dữ liệu gửi lên |
| 401 | Sai mã máy hoặc khóa máy, hoặc máy chưa được cấp khóa | Báo nhân viên nhập lại khóa |
| 403 | Máy đang ở trạng thái bảo trì hoặc ngừng hoạt động | Hiện "Máy tạm ngừng phục vụ" |
| 409 | `requestId` đã dùng với thẻ hoặc số tiền khác | Lỗi lập trình, kiểm tra cách tạo `requestId` |
| 5xx | Lỗi server, chưa rõ kết quả | Làm như khi không nhận được phản hồi |

`message` có thể là chuỗi hoặc mảng chuỗi.

### Ví dụ

```js
async function pay({ cardId, amount, requestId }) {
  const res = await fetch(`${BASE_URL}/vending/payments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Machine-Code": machineCode,
      "X-Machine-Secret": machineSecret,
    },
    body: JSON.stringify({ cardId, amount, requestId }),
  });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(String(body.message)), { status: res.status });
  return body.data.paid === true;
}
```

### Lưu ý

- **Không ghi khóa máy vào mã nguồn, file `.env` của bản build hay log.** Mỗi máy có khóa riêng, nhập trên màn hình cài đặt và lưu trên chính máy đó.
- Nếu ứng dụng chạy bằng trình duyệt, gửi tên miền cho backend để được cấp quyền (CORS). Ứng dụng Android gọi trực tiếp thì không cần.
- Khóa nút và đầu đọc thẻ trong lúc chờ kết quả.
- Chỉ trừ tiền trong ví, không trích ngân hàng đã liên kết và không cho mua nợ.
- API không nhận tên món và **không trừ tồn kho**. Máy tự quản lý số hàng trong khay.
- Chưa có API hoàn tiền cho máy. Nếu đã `paid: true` mà kẹt hàng, máy lưu log và báo nhân viên xử lý.

## B. Trang admin: khai báo khóa máy

Mọi API cần `Authorization: Bearer <token>` của `ADMIN` hoặc `MANAGER`. Riêng tạo máy chỉ dành cho `ADMIN`. `MANAGER` chỉ thao tác được với máy thuộc chi nhánh của mình.

### 1. Tạo máy: `POST /vending-machines`

```json
{
  "name": "Máy sảnh A",
  "branchId": "<uuid>",
  "location": "Sảnh A",
  "secret": "<khóa máy>"
}
```

- **Mã máy do hệ thống tự sinh** (`VM001`, `VM002`...) và trả về ở `data.code`. Hiện mã này cho người dùng vì máy cần nó cho header `X-Machine-Code`. Vẫn gửi được `code` nếu muốn tự đặt.
- `secret`: 16 đến 128 ký tự, không dấu và không khoảng trắng. Nên tạo ngẫu nhiên thay vì tự đặt.
- API **không trả lại khóa**, nên màn hình phải cho sao chép trước khi lưu.
- Bỏ trống `secret` thì máy chưa thanh toán được cho đến khi cấp khóa ở bước 2.
- `PATCH /vending-machines/:id` không đổi được khóa.

`data.id` trong kết quả dùng cho bước 2. Máy phải thuộc đúng chi nhánh của học sinh thì học sinh mới quẹt thẻ được. Danh sách, sửa và xóa máy: xem `VENDING_MACHINE_ADMIN_API.md`.

### 2. Đổi khóa, hoặc cấp khóa cho máy chưa có: `POST /vending-machines/:id/secret`

Không có body. Kết quả (HTTP 201):

```json
{ "success": true, "message": "Thành công", "data": { "code": "VM001", "secret": "<64 ký tự>" } }
```

- Khóa ở API này do server tạo.
- Khóa **chỉ trả về một lần**. Server chỉ lưu bản băm nên không xem lại được, quên thì phải cấp khóa mới.
- Cấp khóa mới thì khóa cũ **hết hiệu lực ngay**, máy không bán được cho đến khi nhập khóa mới.

| HTTP | Khi nào |
|---|---|
| 401 | Chưa đăng nhập hoặc token hết hạn |
| 403 | Không đủ quyền hoặc máy thuộc chi nhánh khác |
| 404 | Không tìm thấy máy |

### 3. Giao diện đề xuất

**Form Thêm máy:** thêm ô **Khóa máy**, có nút tạo ngẫu nhiên và nút sao chép.

**Trang chi tiết máy** (đổi khóa, làm sau cũng được):

- Hiện mã máy và nút **Cấp khóa mới**.
- Trước khi gọi API, hỏi xác nhận: "Khóa cũ sẽ hết hiệu lực ngay và máy ngừng bán cho đến khi nhập khóa mới. Tiếp tục?"
- Sau khi cấp, mở hộp thoại hiện mã máy và khóa, có nút sao chép và dòng "Khóa chỉ hiện một lần, hãy lưu lại trước khi đóng".
- Đóng hộp thoại thì xóa khóa khỏi bộ nhớ. Không lưu vào `localStorage`, không ghi log.

API hiện chưa cho biết máy đã được cấp khóa hay chưa.

### 4. Khi mất máy hoặc nghi lộ khóa

Cấp khóa mới, hoặc tạm dừng máy bằng `PATCH /vending-machines/:id` với `{ "status": "INACTIVE" }`. Mở lại bằng `{ "status": "ACTIVE" }`.

## C. Trang admin: đăng ký thẻ

Khách hàng, thẻ và ví dùng chung với căn tin. Liên kết thẻ với khách hàng để quẹt là trừ đúng ví; khách **không cần** tài khoản đăng nhập để mua tại máy. Nếu khách có tài khoản học sinh thì thẻ cũng đăng nhập được ở `POST /auth/login/student`.

### Gắn thẻ ngay khi thêm khách hàng: `POST /customers`

Gửi thêm trường `cardId` (không bắt buộc, tối đa 64 ký tự) cùng các trường hiện có:

```json
{ "customerCode": "KH000123", "fullName": "Nguyễn Văn A", "cardId": "0012345678" }
```

- Vai trò được gửi `cardId`: `ADMIN`, `MANAGER`, `CASHIER`. Vai trò khác nhận 403.
- Thẻ đã thuộc người khác: trả 409 `Thẻ đã được liên kết với khách hàng khác` và **không tạo khách hàng**. Lưu ý mã khách hàng trùng cũng trả 409, với `message` khác.
- `PUT /customers/:id` không nhận `cardId`. Khách đã có thì dùng các API bên dưới.
- Khách mới có số dư 0, cần nạp tiền trước khi quẹt.

### Quản lý thẻ của khách đã có

Các API `/student-cards` cần `Authorization: Bearer <token>` của `ADMIN` hoặc `MANAGER`. `MANAGER` chỉ thao tác được với khách hàng thuộc chi nhánh của mình.

| API | Mô tả |
|---|---|
| `GET /student-cards/students` | Tìm học sinh kèm các thẻ đã liên kết |
| `POST /student-cards` | Liên kết thẻ |
| `PATCH /student-cards/:id` | Khóa hoặc mở lại thẻ |
| `DELETE /student-cards/:id` | Gỡ liên kết |

### 1. Tìm học sinh: `GET /student-cards/students?keyword=an&page=1&size=10`

| Query | Mô tả |
|---|---|
| `keyword` | Một phần tên, mã khách hàng, mã học sinh hoặc số điện thoại; hoặc **đúng** mã thẻ để tra thẻ đang thuộc về ai |
| `branchId` | Lọc chi nhánh, dành cho `ADMIN` |
| `page`, `size` | Mặc định 1 và 10 |

```json
{
  "success": true,
  "message": "Thành công",
  "data": {
    "data": [
      {
        "customerId": "<uuid>",
        "customerCode": "KH000123",
        "fullName": "Nguyễn Văn A",
        "studentCode": "HS0001",
        "phone": null,
        "cards": [
          {
            "id": "<uuid>",
            "cardUid": "0012345678",
            "cardNumber": null,
            "status": "ACTIVE",
            "issuedAt": "2026-12-31T02:31:45.184Z",
            "expiredAt": null
          }
        ]
      }
    ],
    "page": 1,
    "size": 10,
    "total": 1
  }
}
```

Tìm phân biệt dấu tiếng Việt, không phân biệt hoa thường.

### 2. Liên kết thẻ: `POST /student-cards`

| Trường | Bắt buộc | Mô tả |
|---|---|---|
| `customerId` | Có | Lấy từ kết quả tìm học sinh |
| `cardUid` | Có | Mã đầu đọc trả về khi quẹt thẻ, tối đa 64 ký tự |
| `cardNumber` | Không | Số in trên thẻ, nếu khác `cardUid` |

```json
{ "customerId": "<uuid>", "cardUid": "0012345678" }
```

Kết quả (HTTP 201): `data` là thẻ vừa liên kết, cấu trúc như `cards[]` ở trên, có thêm `customerId`.

> **Mã thẻ lúc đăng ký phải giống hệt mã máy bán hàng đọc được** (thập phân hay hex, hoa hay thường, số 0 ở đầu). Nên dùng đầu đọc cùng loại, và quẹt thử một thẻ trên máy trước khi đăng ký hàng loạt.

Một học sinh có thể có nhiều thẻ. Thẻ mới không tự khóa thẻ cũ.

### 3. Khóa hoặc mở lại: `PATCH /student-cards/:id`

`:id` là `cards[].id`, không phải mã thẻ.

```json
{ "status": "INACTIVE" }
```

`INACTIVE` là khóa, `ACTIVE` là mở lại. Có hiệu lực ngay ở lần quẹt tiếp theo.

### 4. Gỡ liên kết: `DELETE /student-cards/:id`

Xóa liên kết để gắn thẻ cho học sinh khác. Lịch sử giao dịch và số dư ví không đổi.

### Lỗi

| HTTP | Khi nào |
|---|---|
| 400 | Dữ liệu sai, hoặc khách hàng là tài khoản nhân viên |
| 401 | Chưa đăng nhập hoặc token hết hạn |
| 403 | Không đủ quyền hoặc học sinh thuộc chi nhánh khác |
| 404 | Không tìm thấy học sinh hoặc thẻ |
| 409 | Thẻ đã được liên kết. Tìm bằng `keyword` là mã thẻ để biết của ai (`MANAGER` không thấy học sinh chi nhánh khác) |

### Luồng màn hình đề xuất

1. Tìm và chọn học sinh, hiện các thẻ đang có.
2. Bấm **Đăng ký thẻ**, đặt con trỏ vào ô mã thẻ rồi quẹt. Đầu đọc USB thường gõ mã như bàn phím và kết thúc bằng Enter.
3. Hiện tên học sinh và mã thẻ để xác nhận, rồi gọi `POST /student-cards`.
4. **Mất thẻ:** khóa thẻ cũ trước, sau đó đăng ký thẻ mới. Số dư nằm ở ví nên không cần chuyển tiền.
5. **Gắn nhầm:** gỡ liên kết rồi đăng ký lại cho đúng học sinh.
