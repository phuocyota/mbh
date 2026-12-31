# API quản lý máy bán hàng (trang admin)

Quản lý máy, kệ và khay. **Chưa gồm điều khiển cơ học**: phần này sẽ nối webhook riêng cho từng máy.

- Mọi API cần `Authorization: Bearer <token>`. Kết quả nằm trong `data`.
- Xem: `ADMIN`, `MANAGER`, `SUPERVISOR`. Thêm, xóa, chuyển chi nhánh: chỉ `ADMIN`. Sửa thông tin, lưu kệ và khay: `ADMIN`, `MANAGER`.
- `ADMIN` dùng được mọi chi nhánh, vai trò khác chỉ dùng được chi nhánh trong token.
- Số lượng trong khay do người vận hành nhập, **không trừ hay cộng tồn kho chi nhánh**.

| API | Mô tả |
|---|---|
| `GET /vending-machines` | Danh sách, lọc `branchId`, `status`, `page`, `size` |
| `GET /vending-machines/:id` | Chi tiết kèm kệ và khay |
| `POST /vending-machines` | Thêm máy |
| `PATCH /vending-machines/:id` | Sửa thông tin máy, chỉ gửi trường cần đổi |
| `PUT /vending-machines/:id/shelves` | Lưu **toàn bộ** sơ đồ kệ và khay |
| `DELETE /vending-machines/:id` | Xóa máy đã hết hàng trong khay |

## Máy

```json
{
  "code": "VM001",
  "name": "Máy sảnh A",
  "branchId": "<uuid>",
  "location": "Sảnh A",
  "serialNumber": null,
  "model": null,
  "status": "ACTIVE"
}
```

Bắt buộc khi thêm: `code` (không trùng), `name`, `branchId`. `status`: `ACTIVE` (mặc định), `MAINTENANCE`, `INACTIVE`; đây là trạng thái do người dùng đặt, không phải tình trạng kết nối.

Danh sách trả `{ data, page, size, total }`; mỗi máy có thêm `branchName`, `slotCount`, `lowSlotCount` (số khay đang bật, có sản phẩm và số lượng ≤ `lowThreshold`).

## Kệ và khay

`PUT /vending-machines/:id/shelves`

```json
{
  "shelves": [
    {
      "label": "A",
      "slots": [
        { "code": "A01", "productId": "<uuid>", "quantity": 5, "capacity": 10, "lowThreshold": 2, "active": true },
        { "code": "A02", "productId": null, "quantity": 0, "capacity": 10, "lowThreshold": 2, "active": true }
      ]
    }
  ]
}
```

- Gửi đủ mọi kệ và khay: khay không có trong danh sách sẽ bị **xóa**. Thứ tự gửi lên là thứ tự hiển thị.
- Khay được nhận diện theo `code`, nên đổi mã khay nghĩa là xóa khay cũ và tạo khay mới.
- API này, `GET /:id`, `POST` và `PATCH` đều trả máy kèm `branchName` và `shelves`; mỗi khay có thêm `id`, `productName`.

## Lỗi

| HTTP | Khi nào |
|---|---|
| 400 | Dữ liệu sai; trùng kệ/khay; số lượng vượt sức chứa; có hàng nhưng chưa chọn sản phẩm; xóa khay/máy còn hàng; sản phẩm không thuộc chi nhánh |
| 403 | Không đủ quyền hoặc khác chi nhánh (`CROSS_BRANCH_FORBIDDEN`) |
| 404 | Không tìm thấy máy |
| 409 | Mã máy đã tồn tại |

`message` có thể là chuỗi hoặc mảng chuỗi.
