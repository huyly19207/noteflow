'use client';

import React from 'react';
import type { DiagramNode } from '@note/shared-types';

export interface DiagramShapeSpec {
  shape: string;
  label: string;
  keywords?: string;
  defaultW: number;
  defaultH: number;
  defaultText: string;
  defaultDetails?: string;
  fill: string;
  stroke: string;
}

export interface DiagramShapeCategory {
  id: string;
  name: string;
  defaultOpen?: boolean;
  items: DiagramShapeSpec[];
}

export const FILL_PRESETS: { id: string; label: string; dark: string; light: string; stroke: string }[] = [
  { id: 'slate', label: 'Xám trung tính', dark: '#1E2028', light: '#F8FAFC', stroke: '#64748B' },
  { id: 'indigo', label: 'Chàm Indigo', dark: '#23244A', light: '#EEF2FF', stroke: '#6366F1' },
  { id: 'sky', label: 'Xanh dương', dark: '#132A3E', light: '#E0F2FE', stroke: '#0EA5E9' },
  { id: 'emerald', label: 'Xanh lá', dark: '#122E26', light: '#ECFDF5', stroke: '#10B981' },
  { id: 'amber', label: 'Vàng cam', dark: '#302412', light: '#FEF3C7', stroke: '#F59E0B' },
  { id: 'rose', label: 'Đỏ hồng', dark: '#351821', light: '#FFE4E6', stroke: '#F43F5E' },
  { id: 'purple', label: 'Tím', dark: '#291B3A', light: '#F3E8FF', stroke: '#A855F7' },
  { id: 'cyan', label: 'Ngọc', dark: '#122C34', light: '#ECFEFF', stroke: '#06B6D4' },
  { id: 'transparent', label: 'Trong suốt', dark: 'transparent', light: 'transparent', stroke: 'transparent' },
];

export function resolveFillColor(fillId: string, darkMode: boolean): string {
  const preset = FILL_PRESETS.find((f) => f.id === fillId);
  if (preset) return darkMode ? preset.dark : preset.light;
  return fillId;
}

/**
 * Complete 7-category draw.io shape catalog in Vietnamese:
 * 1. Linh tinh (General / Misc)
 * 2. Nâng cao (Advanced)
 * 3. Cơ bản (Basic)
 * 4. Các mũi tên (Arrows)
 * 5. Lưu đồ (Flowchart)
 * 6. Mối quan hệ của đối tượng (Entity Relation / ERD)
 * 7. UML
 */
export const DRAWIO_CATEGORIES: DiagramShapeCategory[] = [
  {
    id: 'general',
    name: 'Linh tinh',
    defaultOpen: true,
    items: [
      { shape: 'rect', label: 'Hình chữ nhật', keywords: 'rectangle box', defaultW: 140, defaultH: 60, defaultText: 'Hình chữ nhật', fill: 'slate', stroke: '#64748B' },
      { shape: 'rounded', label: 'Chữ nhật bo tròn', keywords: 'rounded rect', defaultW: 140, defaultH: 60, defaultText: 'Bo tròn', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'text', label: 'Văn bản', keywords: 'text label', defaultW: 130, defaultH: 36, defaultText: 'Văn bản', fill: 'transparent', stroke: 'transparent' },
      { shape: 'ellipse', label: 'Hình elip', keywords: 'oval ellipse', defaultW: 130, defaultH: 74, defaultText: 'Elip', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'circle', label: 'Hình tròn', keywords: 'circle', defaultW: 84, defaultH: 84, defaultText: 'Tròn', fill: 'emerald', stroke: '#10B981' },
      { shape: 'diamond', label: 'Hình thoi', keywords: 'rhombus diamond', defaultW: 120, defaultH: 90, defaultText: 'Hình thoi', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'parallelogram', label: 'Hình bình hành', keywords: 'parallelogram', defaultW: 150, defaultH: 60, defaultText: 'Bình hành', fill: 'purple', stroke: '#A855F7' },
      { shape: 'trapezoid', label: 'Hình thang', keywords: 'trapezoid', defaultW: 150, defaultH: 60, defaultText: 'Hình thang', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'hexagon', label: 'Hình lục giác', keywords: 'hexagon', defaultW: 140, defaultH: 76, defaultText: 'Lục giác', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'triangle', label: 'Hình tam giác', keywords: 'triangle', defaultW: 110, defaultH: 94, defaultText: 'Tam giác', fill: 'rose', stroke: '#F43F5E' },
      { shape: 'database', label: 'Hình trụ (DB)', keywords: 'cylinder database', defaultW: 116, defaultH: 86, defaultText: 'Database', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'cloud', label: 'Đám mây', keywords: 'cloud', defaultW: 156, defaultH: 88, defaultText: 'Cloud', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'document', label: 'Tài liệu', keywords: 'document wave', defaultW: 140, defaultH: 76, defaultText: 'Tài liệu', fill: 'slate', stroke: '#64748B' },
      { shape: 'cube', label: 'Khối hộp 3D', keywords: 'cube 3d box', defaultW: 124, defaultH: 92, defaultText: 'Khối 3D', fill: 'purple', stroke: '#A855F7' },
    ],
  },
  {
    id: 'advanced',
    name: 'Nâng cao',
    defaultOpen: false,
    items: [
      { shape: 'container', label: 'Khung nhóm', keywords: 'container group', defaultW: 240, defaultH: 150, defaultText: 'Nhóm / Container', fill: 'slate', stroke: '#64748B' },
      { shape: 'swimlane', label: 'Làn bơi (Swimlane)', keywords: 'swimlane pool', defaultW: 280, defaultH: 130, defaultText: 'Làn xử lý', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'table_box', label: 'Bảng danh sách', keywords: 'table list', defaultW: 180, defaultH: 120, defaultText: 'Danh sách', defaultDetails: 'Mục 1\nMục 2\nMục 3', fill: 'slate', stroke: '#64748B' },
      { shape: 'card', label: 'Thẻ gấp góc (Card)', keywords: 'card', defaultW: 150, defaultH: 86, defaultText: 'Thẻ thông tin', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'callout', label: 'Bong bóng chú thích', keywords: 'callout speech bubble', defaultW: 160, defaultH: 84, defaultText: 'Chú thích', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'note', label: 'Ghi chú (Note)', keywords: 'sticky note fold', defaultW: 140, defaultH: 92, defaultText: 'Ghi chú', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'step', label: 'Bước tiến trình', keywords: 'step chevron process', defaultW: 150, defaultH: 60, defaultText: 'Bước 1', fill: 'emerald', stroke: '#10B981' },
      { shape: 'process_double', label: 'Khối lồng (Subprocess)', keywords: 'double border subprocess', defaultW: 160, defaultH: 68, defaultText: 'Quy trình con', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'folder_shape', label: 'Thư mục (Folder)', keywords: 'folder', defaultW: 150, defaultH: 94, defaultText: 'Thư mục', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'brace_left', label: 'Ngoặc nhọn chú thích', keywords: 'curly brace bracket', defaultW: 120, defaultH: 90, defaultText: 'Ghi chú', fill: 'transparent', stroke: '#818CF8' },
    ],
  },
  {
    id: 'basic',
    name: 'Cơ bản',
    defaultOpen: false,
    items: [
      { shape: 'pentagon', label: 'Ngũ giác', keywords: 'pentagon', defaultW: 112, defaultH: 104, defaultText: 'Ngũ giác', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'octagon', label: 'Bát giác', keywords: 'octagon stop', defaultW: 112, defaultH: 112, defaultText: 'Bát giác', fill: 'rose', stroke: '#F43F5E' },
      { shape: 'star', label: 'Ngôi sao', keywords: 'star', defaultW: 110, defaultH: 106, defaultText: 'Sao', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'cross', label: 'Dấu cộng', keywords: 'cross plus', defaultW: 96, defaultH: 96, defaultText: '+', fill: 'emerald', stroke: '#10B981' },
      { shape: 'heart', label: 'Trái tim', keywords: 'heart', defaultW: 108, defaultH: 98, defaultText: '', fill: 'rose', stroke: '#F43F5E' },
      { shape: 'banner', label: 'Biểu ngữ (Banner)', keywords: 'ribbon banner', defaultW: 170, defaultH: 60, defaultText: 'Biểu ngữ', fill: 'purple', stroke: '#A855F7' },
      { shape: 'frame', label: 'Khung viền', keywords: 'frame border', defaultW: 160, defaultH: 100, defaultText: 'Khung', fill: 'slate', stroke: '#64748B' },
      { shape: 'ring', label: 'Vòng tròn rỗng', keywords: 'ring donut', defaultW: 96, defaultH: 96, defaultText: '', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'pie', label: 'Hình quạt (Pie)', keywords: 'pie wedge', defaultW: 96, defaultH: 96, defaultText: '', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'pill', label: 'Viên thuốc (Pill)', keywords: 'pill stadium capsule', defaultW: 150, defaultH: 48, defaultText: 'Nhãn', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'shield_shape', label: 'Khiên bảo mật', keywords: 'shield security', defaultW: 100, defaultH: 112, defaultText: 'Bảo mật', fill: 'emerald', stroke: '#10B981' },
      { shape: 'arc', label: 'Cung tròn', keywords: 'arc curve', defaultW: 110, defaultH: 72, defaultText: '', fill: 'transparent', stroke: '#818CF8' },
    ],
  },
  {
    id: 'arrows',
    name: 'Các mũi tên',
    defaultOpen: false,
    items: [
      { shape: 'arrow_right', label: 'Mũi tên phải', keywords: 'arrow right', defaultW: 140, defaultH: 52, defaultText: '', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'arrow_left', label: 'Mũi tên trái', keywords: 'arrow left', defaultW: 140, defaultH: 52, defaultText: '', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'arrow_up', label: 'Mũi tên lên', keywords: 'arrow up', defaultW: 56, defaultH: 120, defaultText: '', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'arrow_down', label: 'Mũi tên xuống', keywords: 'arrow down', defaultW: 56, defaultH: 120, defaultText: '', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'arrow_double_h', label: 'Mũi tên 2 chiều ngang', keywords: 'double arrow horizontal', defaultW: 160, defaultH: 52, defaultText: '', fill: 'emerald', stroke: '#10B981' },
      { shape: 'arrow_double_v', label: 'Mũi tên 2 chiều dọc', keywords: 'double arrow vertical', defaultW: 56, defaultH: 130, defaultText: '', fill: 'emerald', stroke: '#10B981' },
      { shape: 'arrow_bent', label: 'Mũi tên gập góc', keywords: 'bent turn arrow', defaultW: 120, defaultH: 100, defaultText: '', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'arrow_u', label: 'Mũi tên chữ U', keywords: 'u-turn loop arrow', defaultW: 120, defaultH: 100, defaultText: '', fill: 'purple', stroke: '#A855F7' },
      { shape: 'arrow_chevron', label: 'Mũi tên khối Chevron', keywords: 'chevron arrow', defaultW: 150, defaultH: 56, defaultText: 'Bước', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'arrow_notched', label: 'Mũi tên đuôi khuyết', keywords: 'notched arrow', defaultW: 150, defaultH: 56, defaultText: '', fill: 'rose', stroke: '#F43F5E' },
    ],
  },
  {
    id: 'flowchart',
    name: 'Lưu đồ',
    defaultOpen: false,
    items: [
      { shape: 'fc_terminator', label: 'Bắt đầu / Kết thúc', keywords: 'terminator start end', defaultW: 150, defaultH: 52, defaultText: 'Bắt đầu', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'fc_process', label: 'Xử lý (Process)', keywords: 'process step', defaultW: 156, defaultH: 64, defaultText: 'Xử lý', fill: 'slate', stroke: '#64748B' },
      { shape: 'fc_decision', label: 'Điều kiện (Decision)', keywords: 'decision if', defaultW: 132, defaultH: 92, defaultText: 'Điều kiện?', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'fc_data', label: 'Dữ liệu (I/O)', keywords: 'data input output', defaultW: 156, defaultH: 60, defaultText: 'Dữ liệu', fill: 'purple', stroke: '#A855F7' },
      { shape: 'fc_predefined', label: 'Quy trình định sẵn', keywords: 'predefined subprocess', defaultW: 160, defaultH: 64, defaultText: 'Hàm con', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'fc_document', label: 'Tài liệu', keywords: 'document', defaultW: 144, defaultH: 74, defaultText: 'Tài liệu', fill: 'slate', stroke: '#64748B' },
      { shape: 'fc_multi_doc', label: 'Nhiều tài liệu', keywords: 'multiple documents', defaultW: 152, defaultH: 82, defaultText: 'Nhiều tài liệu', fill: 'slate', stroke: '#64748B' },
      { shape: 'fc_manual_input', label: 'Nhập thủ công', keywords: 'manual input', defaultW: 150, defaultH: 66, defaultText: 'Nhập tay', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'fc_preparation', label: 'Chuẩn bị (Loop)', keywords: 'preparation hexagon', defaultW: 150, defaultH: 68, defaultText: 'Khởi tạo', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'fc_delay', label: 'Trì hoãn (Delay)', keywords: 'delay wait', defaultW: 140, defaultH: 64, defaultText: 'Chờ', fill: 'rose', stroke: '#F43F5E' },
      { shape: 'fc_database', label: 'Cơ sở dữ liệu', keywords: 'database storage', defaultW: 120, defaultH: 86, defaultText: 'CSDL', fill: 'emerald', stroke: '#10B981' },
      { shape: 'fc_internal_storage', label: 'Bộ nhớ trong', keywords: 'internal storage', defaultW: 136, defaultH: 80, defaultText: 'Bộ nhớ', fill: 'slate', stroke: '#64748B' },
      { shape: 'fc_display', label: 'Hiển thị (Display)', keywords: 'display screen', defaultW: 150, defaultH: 64, defaultText: 'Hiển thị', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'fc_merge', label: 'Gộp luồng (Merge)', keywords: 'merge triangle', defaultW: 100, defaultH: 84, defaultText: 'Gộp', fill: 'amber', stroke: '#F59E0B' },
    ],
  },
  {
    id: 'erd',
    name: 'Mối quan hệ của đối tượng',
    defaultOpen: false,
    items: [
      { shape: 'erd_table', label: 'Bảng thực thể (Table)', keywords: 'erd table entity pk fk', defaultW: 190, defaultH: 132, defaultText: 'Users', defaultDetails: 'PK  id : uuid\n    email : varchar\n    name : varchar', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'erd_entity', label: 'Thực thể (Entity)', keywords: 'entity', defaultW: 144, defaultH: 60, defaultText: 'Thực thể', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'erd_weak_entity', label: 'Thực thể yếu', keywords: 'weak entity double', defaultW: 150, defaultH: 64, defaultText: 'Thực thể yếu', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'erd_relationship', label: 'Quan hệ (Relation)', keywords: 'relationship diamond', defaultW: 132, defaultH: 84, defaultText: 'Sở hữu', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'erd_weak_rel', label: 'Quan hệ yếu', keywords: 'weak relationship', defaultW: 136, defaultH: 88, defaultText: 'Thuộc về', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'erd_attribute', label: 'Thuộc tính', keywords: 'attribute oval', defaultW: 130, defaultH: 58, defaultText: 'Thuộc tính', fill: 'emerald', stroke: '#10B981' },
      { shape: 'erd_key_attr', label: 'Khóa chính (PK)', keywords: 'key primary attribute', defaultW: 130, defaultH: 58, defaultText: 'ID (PK)', fill: 'emerald', stroke: '#10B981' },
      { shape: 'erd_multi_attr', label: 'Thuộc tính đa trị', keywords: 'multivalued attribute', defaultW: 136, defaultH: 62, defaultText: 'Đa trị', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'erd_derived_attr', label: 'Thuộc tính suy diễn', keywords: 'derived dashed attribute', defaultW: 136, defaultH: 60, defaultText: 'Suy diễn', fill: 'purple', stroke: '#A855F7' },
    ],
  },
  {
    id: 'uml',
    name: 'UML',
    defaultOpen: false,
    items: [
      { shape: 'uml_class', label: 'Lớp (Class)', keywords: 'uml class', defaultW: 196, defaultH: 136, defaultText: 'UserService', defaultDetails: '- id: string\n- email: string\n---\n+ login(): Token', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'uml_interface', label: 'Giao diện (Interface)', keywords: 'uml interface', defaultW: 196, defaultH: 124, defaultText: '<<interface>>\nIRepository', defaultDetails: '+ findById(id)\n+ save(entity)', fill: 'sky', stroke: '#0EA5E9' },
      { shape: 'uml_actor', label: 'Tác nhân (Actor)', keywords: 'uml actor stickman user', defaultW: 76, defaultH: 112, defaultText: 'Người dùng', fill: 'transparent', stroke: '#818CF8' },
      { shape: 'uml_usecase', label: 'Ca sử dụng (Use Case)', keywords: 'uml usecase oval', defaultW: 150, defaultH: 68, defaultText: 'Đăng nhập', fill: 'emerald', stroke: '#10B981' },
      { shape: 'uml_package', label: 'Gói (Package)', keywords: 'uml package module', defaultW: 176, defaultH: 112, defaultText: 'Package', fill: 'amber', stroke: '#F59E0B' },
      { shape: 'uml_component', label: 'Thành phần (Component)', keywords: 'uml component', defaultW: 170, defaultH: 82, defaultText: 'Component', fill: 'purple', stroke: '#A855F7' },
      { shape: 'uml_node', label: 'Nút triển khai (Node)', keywords: 'uml deployment node 3d', defaultW: 156, defaultH: 96, defaultText: 'Server Node', fill: 'cyan', stroke: '#06B6D4' },
      { shape: 'uml_lifeline', label: 'Đường sống (Lifeline)', keywords: 'uml sequence lifeline', defaultW: 130, defaultH: 200, defaultText: ':Controller', fill: 'slate', stroke: '#64748B' },
      { shape: 'uml_state', label: 'Trạng thái (State)', keywords: 'uml state machine', defaultW: 156, defaultH: 84, defaultText: 'Đang xử lý', defaultDetails: 'entry / khởi tạo', fill: 'emerald', stroke: '#10B981' },
      { shape: 'uml_initial', label: 'Bắt đầu (Initial)', keywords: 'uml start dot initial', defaultW: 36, defaultH: 36, defaultText: '', fill: 'indigo', stroke: '#6366F1' },
      { shape: 'uml_final', label: 'Kết thúc (Final)', keywords: 'uml end bullseye final', defaultW: 40, defaultH: 40, defaultText: '', fill: 'rose', stroke: '#F43F5E' },
      { shape: 'uml_note', label: 'Ghi chú UML', keywords: 'uml note comment', defaultW: 148, defaultH: 82, defaultText: 'Ghi chú UML', fill: 'amber', stroke: '#F59E0B' },
    ],
  },
];

export const ALL_DRAWIO_SHAPES: DiagramShapeSpec[] = DRAWIO_CATEGORIES.flatMap((c) => c.items);

export function isStructuredBoxShape(shape: string): boolean {
  return (
    shape === 'erd_table' ||
    shape === 'uml_class' ||
    shape === 'uml_interface' ||
    shape === 'table_box' ||
    shape === 'uml_state'
  );
}

/**
 * Generates pure SVG markup string for any of the 80 draw.io shapes (used both for thumbnails & SVG/PNG export).
 */
export function buildShapeSvgGeometry(
  shape: string,
  w: number,
  h: number,
  fill: string,
  stroke: string,
  sw: number
): string {
  const s = stroke === 'transparent' ? 'none' : stroke;
  const f = fill === 'transparent' ? 'none' : fill;

  switch (shape) {
    case 'text':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="none" stroke="none"/>`;
    case 'rounded':
    case 'fc_terminator':
    case 'pill':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="${Math.min(26, h / 2)}" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
    case 'rect':
    case 'fc_process':
    case 'erd_entity':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="6" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
    case 'circle':
    case 'ellipse':
    case 'erd_attribute':
    case 'erd_key_attr':
    case 'uml_usecase':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
    case 'erd_multi_attr':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}"/><ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(2, w / 2 - 5)}" ry="${Math.max(2, h / 2 - 5)}" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.75)}"/>`;
    case 'erd_derived_attr':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-dasharray="5 4"/>`;
    case 'diamond':
    case 'fc_decision':
    case 'erd_relationship':
      return `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'erd_weak_rel':
      return `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/><polygon points="${w / 2},6 ${w - 8},${h / 2} ${w / 2},${h - 6} 8,${h / 2}" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.75)}"/>`;
    case 'erd_weak_entity':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="${f}" stroke="${s}" stroke-width="${sw}"/><rect x="5" y="5" width="${Math.max(2, w - 10)}" height="${Math.max(2, h - 10)}" rx="2" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.75)}"/>`;
    case 'parallelogram':
    case 'fc_data': {
      const sk = Math.min(22, w * 0.16);
      return `<polygon points="${sk},0 ${w},0 ${w - sk},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'trapezoid': {
      const sk = Math.min(24, w * 0.18);
      return `<polygon points="${sk},0 ${w - sk},0 ${w},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'hexagon':
    case 'fc_preparation': {
      const dx = Math.min(24, w * 0.2);
      return `<polygon points="${dx},0 ${w - dx},0 ${w},${h / 2} ${w - dx},${h} ${dx},${h} 0,${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'triangle':
      return `<polygon points="${w / 2},0 ${w},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'fc_merge':
      return `<polygon points="0,0 ${w},0 ${w / 2},${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'pentagon':
      return `<polygon points="${w / 2},0 ${w},${h * 0.38} ${w * 0.81},${h} ${w * 0.19},${h} 0,${h * 0.38}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'octagon': {
      const o = Math.min(w, h) * 0.29;
      return `<polygon points="${o},0 ${w - o},0 ${w},${o} ${w},${h - o} ${w - o},${h} ${o},${h} 0,${h - o} 0,${o}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'star': {
      const cx = w / 2;
      const cy = h / 2;
      const ro = Math.min(w, h) * 0.49;
      const ri = ro * 0.42;
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? ro : ri;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(' ')}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'cross': {
      const a = w * 0.33;
      const b = w * 0.67;
      const c = h * 0.33;
      const d = h * 0.67;
      return `<polygon points="${a},0 ${b},0 ${b},${c} ${w},${c} ${w},${d} ${b},${d} ${b},${h} ${a},${h} ${a},${d} 0,${d} 0,${c} ${a},${c}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'heart':
      return `<path d="M ${w * 0.5} ${h * 0.92} C ${w * 0.15} ${h * 0.68}, 0 ${h * 0.42}, 0 ${h * 0.28} C 0 ${h * 0.1}, ${w * 0.16} 0, ${w * 0.3} 0 C ${w * 0.4} 0, ${w * 0.47} ${h * 0.08}, ${w * 0.5} ${h * 0.18} C ${w * 0.53} ${h * 0.08}, ${w * 0.6} 0, ${w * 0.7} 0 C ${w * 0.84} 0, ${w} ${h * 0.1}, ${w} ${h * 0.28} C ${w} ${h * 0.42}, ${w * 0.85} ${h * 0.68}, ${w * 0.5} ${h * 0.92} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'banner':
      return `<polygon points="0,0 ${w},0 ${w * 0.9},${h / 2} ${w},${h} 0,${h} ${w * 0.1},${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'frame':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="${f}" stroke="${s}" stroke-width="${sw}"/><rect x="${Math.min(14, w * 0.14)}" y="${Math.min(14, h * 0.14)}" width="${Math.max(4, w - Math.min(28, w * 0.28))}" height="${Math.max(4, h - Math.min(28, h * 0.28))}" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.75)}"/>`;
    case 'ring':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}"/><ellipse cx="${w / 2}" cy="${h / 2}" rx="${w * 0.26}" ry="${h * 0.26}" fill="none" stroke="${s}" stroke-width="${sw}"/>`;
    case 'pie':
      return `<path d="M ${w / 2} ${h / 2} L ${w / 2} 0 A ${w / 2} ${h / 2} 0 1 1 0 ${h / 2} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arc':
      return `<path d="M ${w * 0.1} ${h * 0.85} A ${w * 0.45} ${h * 0.75} 0 0 1 ${w * 0.9} ${h * 0.85}" fill="none" stroke="${s}" stroke-width="${sw * 1.4}" stroke-linecap="round"/>`;
    case 'shield_shape':
      return `<path d="M ${w * 0.5} 0 L ${w} ${h * 0.18} L ${w} ${h * 0.52} C ${w} ${h * 0.78}, ${w * 0.72} ${h * 0.94}, ${w * 0.5} ${h} C ${w * 0.28} ${h * 0.94}, 0 ${h * 0.78}, 0 ${h * 0.52} L 0 ${h * 0.18} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'database':
    case 'fc_database': {
      const ry = Math.min(13, h * 0.18);
      return `<path d="M 0 ${ry} L 0 ${h - ry} A ${w / 2} ${ry} 0 0 0 ${w} ${h - ry} L ${w} ${ry} A ${w / 2} ${ry} 0 0 0 0 ${ry} Z" fill="${f}" stroke="${s}" stroke-width="${sw}"/><ellipse cx="${w / 2}" cy="${ry}" rx="${w / 2}" ry="${ry}" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
    }
    case 'cloud':
      return `<path d="M ${w * 0.25} ${h * 0.82} C ${w * 0.06} ${h * 0.82}, ${w * 0.03} ${h * 0.52}, ${w * 0.18} ${h * 0.44} C ${w * 0.16} ${h * 0.2}, ${w * 0.4} ${h * 0.06}, ${w * 0.56} ${h * 0.18} C ${w * 0.7} ${h * 0.08}, ${w * 0.92} ${h * 0.22}, ${w * 0.88} ${h * 0.46} C ${w * 0.99} ${h * 0.54}, ${w * 0.95} ${h * 0.82}, ${w * 0.78} ${h * 0.82} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'document':
    case 'fc_document':
      return `<path d="M 0 0 L ${w} 0 L ${w} ${h * 0.82} Q ${w * 0.75} ${h * 0.66}, ${w * 0.5} ${h * 0.84} T 0 ${h * 0.84} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'fc_multi_doc':
      return `<rect x="8" y="0" width="${w - 8}" height="${h - 14}" rx="3" fill="${f}" stroke="${s}" stroke-width="${Math.max(1, sw * 0.8)}"/><path d="M 0 8 L ${w - 8} 8 L ${w - 8} ${h * 0.84} Q ${(w - 8) * 0.75} ${h * 0.68}, ${(w - 8) * 0.5} ${h * 0.86} T 0 ${h * 0.86} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'cube':
    case 'uml_node': {
      const d = Math.min(18, w * 0.16, h * 0.2);
      return `<polygon points="0,${d} ${d},0 ${w},0 ${w},${h - d} ${w - d},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/><polyline points="0,${d} ${w - d},${d} ${w},0" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.85)}"/><line x1="${w - d}" y1="${d}" x2="${w - d}" y2="${h}" stroke="${s}" stroke-width="${Math.max(1, sw * 0.85)}"/>`;
    }
    case 'container':
    case 'swimlane': {
      const hh = Math.min(32, h * 0.28);
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="8" fill="${f}" stroke="${s}" stroke-width="${sw}"/><line x1="0" y1="${hh}" x2="${w}" y2="${hh}" stroke="${s}" stroke-width="${Math.max(1, sw * 0.85)}"/>`;
    }
    case 'table_box':
    case 'erd_table':
    case 'uml_class':
    case 'uml_interface':
    case 'uml_state': {
      const hh = Math.min(34, h * 0.34);
      const rx = shape === 'uml_state' ? 14 : 6;
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="${rx}" fill="${f}" stroke="${s}" stroke-width="${sw}"/><line x1="0" y1="${hh}" x2="${w}" y2="${hh}" stroke="${s}" stroke-width="${Math.max(1, sw * 0.85)}"/>`;
    }
    case 'card': {
      const fold = Math.min(20, w * 0.18);
      return `<polygon points="${fold},0 ${w},0 ${w},${h} 0,${h} 0,${fold}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'note':
    case 'uml_note': {
      const fold = Math.min(18, w * 0.16);
      return `<polygon points="0,0 ${w - fold},0 ${w},${fold} ${w},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/><polyline points="${w - fold},0 ${w - fold},${fold} ${w},${fold}" fill="none" stroke="${s}" stroke-width="${Math.max(1, sw * 0.8)}"/>`;
    }
    case 'callout': {
      const bh = h * 0.76;
      return `<path d="M 8 0 L ${w - 8} 0 Q ${w} 0, ${w} 8 L ${w} ${bh - 8} Q ${w} ${bh}, ${w - 8} ${bh} L ${w * 0.38} ${bh} L ${w * 0.22} ${h} L ${w * 0.25} ${bh} L 8 ${bh} Q 0 ${bh}, 0 ${bh - 8} L 0 8 Q 0 0, 8 0 Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'step':
    case 'arrow_chevron': {
      const tip = Math.min(24, w * 0.22);
      return `<polygon points="0,0 ${w - tip},0 ${w},${h / 2} ${w - tip},${h} 0,${h} ${tip},${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'process_double':
    case 'fc_predefined': {
      const inset = Math.min(16, w * 0.12);
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="4" fill="${f}" stroke="${s}" stroke-width="${sw}"/><line x1="${inset}" y1="0" x2="${inset}" y2="${h}" stroke="${s}" stroke-width="${sw}"/><line x1="${w - inset}" y1="0" x2="${w - inset}" y2="${h}" stroke="${s}" stroke-width="${sw}"/>`;
    }
    case 'folder_shape':
    case 'uml_package': {
      const tw = Math.min(64, w * 0.42);
      const th = Math.min(22, h * 0.24);
      return `<path d="M 0 4 Q 0 0, 4 0 L ${tw - 4} 0 L ${tw + 6} ${th} L ${w - 4} ${th} Q ${w} ${th}, ${w} ${th + 4} L ${w} ${h - 4} Q ${w} ${h}, ${w - 4} ${h} L 4 ${h} Q 0 ${h}, 0 ${h - 4} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    case 'brace_left':
      return `<path d="M ${w * 0.28} 2 C ${w * 0.14} 2, ${w * 0.14} ${h * 0.45}, ${w * 0.04} ${h * 0.5} C ${w * 0.14} ${h * 0.55}, ${w * 0.14} ${h - 2}, ${w * 0.28} ${h - 2}" fill="none" stroke="${s}" stroke-width="${sw * 1.25}" stroke-linecap="round"/>`;
    case 'fc_manual_input':
      return `<polygon points="0,${h * 0.24} ${w},0 ${w},${h} 0,${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'fc_delay':
      return `<path d="M 0 0 L ${w - h / 2} 0 A ${h / 2} ${h / 2} 0 0 1 ${w - h / 2} ${h} L 0 ${h} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'fc_internal_storage': {
      const ix = Math.min(18, w * 0.16);
      const iy = Math.min(18, h * 0.22);
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="3" fill="${f}" stroke="${s}" stroke-width="${sw}"/><line x1="${ix}" y1="0" x2="${ix}" y2="${h}" stroke="${s}" stroke-width="${sw}"/><line x1="0" y1="${iy}" x2="${w}" y2="${iy}" stroke="${s}" stroke-width="${sw}"/>`;
    }
    case 'fc_display': {
      const dx = Math.min(24, w * 0.2);
      return `<path d="M ${dx} 0 L ${w - dx} 0 Q ${w} ${h / 2}, ${w - dx} ${h} L ${dx} ${h} L 0 ${h / 2} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
    // Arrows
    case 'arrow_right':
      return `<polygon points="0,${h * 0.28} ${w * 0.68},${h * 0.28} ${w * 0.68},0 ${w},${h / 2} ${w * 0.68},${h} ${w * 0.68},${h * 0.72} 0,${h * 0.72}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_left':
      return `<polygon points="${w},${h * 0.28} ${w * 0.32},${h * 0.28} ${w * 0.32},0 0,${h / 2} ${w * 0.32},${h} ${w * 0.32},${h * 0.72} ${w},${h * 0.72}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_up':
      return `<polygon points="${w * 0.28},${h} ${w * 0.28},${h * 0.32} 0,${h * 0.32} ${w / 2},0 ${w},${h * 0.32} ${w * 0.72},${h * 0.32} ${w * 0.72},${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_down':
      return `<polygon points="${w * 0.28},0 ${w * 0.72},0 ${w * 0.72},${h * 0.68} ${w},${h * 0.68} ${w / 2},${h} 0,${h * 0.68} ${w * 0.28},${h * 0.68}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_double_h':
      return `<polygon points="0,${h / 2} ${w * 0.22},0 ${w * 0.22},${h * 0.28} ${w * 0.78},${h * 0.28} ${w * 0.78},0 ${w},${h / 2} ${w * 0.78},${h} ${w * 0.78},${h * 0.72} ${w * 0.22},${h * 0.72} ${w * 0.22},${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_double_v':
      return `<polygon points="${w / 2},0 ${w},${h * 0.22} ${w * 0.72},${h * 0.22} ${w * 0.72},${h * 0.78} ${w},${h * 0.78} ${w / 2},${h} 0,${h * 0.78} ${w * 0.28},${h * 0.78} ${w * 0.28},${h * 0.22} 0,${h * 0.22}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_bent':
      return `<polygon points="0,${h} 0,${h * 0.24} ${w * 0.65},${h * 0.24} ${w * 0.65},0 ${w},${h * 0.38} ${w * 0.65},${h * 0.76} ${w * 0.65},${h * 0.52} ${w * 0.28},${h * 0.52} ${w * 0.28},${h}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_u':
      return `<path d="M ${w * 0.16} ${h} L ${w * 0.16} ${h * 0.32} C ${w * 0.16} ${h * 0.05}, ${w * 0.78} ${h * 0.05}, ${w * 0.78} ${h * 0.32} L ${w * 0.78} ${h * 0.68} L ${w} ${h * 0.68} L ${w * 0.66} ${h} L ${w * 0.34} ${h * 0.68} L ${w * 0.54} ${h * 0.68} L ${w * 0.54} ${h * 0.36} C ${w * 0.54} ${h * 0.26}, ${w * 0.4} ${h * 0.26}, ${w * 0.4} ${h * 0.36} L ${w * 0.4} ${h} Z" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    case 'arrow_notched':
      return `<polygon points="0,${h * 0.22} ${w * 0.7},${h * 0.22} ${w * 0.7},0 ${w},${h / 2} ${w * 0.7},${h} ${w * 0.7},${h * 0.78} 0,${h * 0.78} ${w * 0.14},${h / 2}" fill="${f}" stroke="${s}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    // UML specials
    case 'uml_actor': {
      const cx = w / 2;
      const hr = Math.min(13, w * 0.2, h * 0.13);
      const hy = hr + 4;
      const bodyTop = hy + hr;
      const bodyBot = h * 0.58;
      return `<circle cx="${cx}" cy="${hy}" r="${hr}" fill="none" stroke="${s}" stroke-width="${sw * 1.15}"/><line x1="${cx}" y1="${bodyTop}" x2="${cx}" y2="${bodyBot}" stroke="${s}" stroke-width="${sw * 1.15}"/><line x1="${cx - hr * 1.9}" y1="${bodyTop + hr * 0.7}" x2="${cx + hr * 1.9}" y2="${bodyTop + hr * 0.7}" stroke="${s}" stroke-width="${sw * 1.15}" stroke-linecap="round"/><line x1="${cx}" y1="${bodyBot}" x2="${cx - hr * 1.5}" y2="${h * 0.79}" stroke="${s}" stroke-width="${sw * 1.15}" stroke-linecap="round"/><line x1="${cx}" y1="${bodyBot}" x2="${cx + hr * 1.5}" y2="${h * 0.79}" stroke="${s}" stroke-width="${sw * 1.15}" stroke-linecap="round"/>`;
    }
    case 'uml_component': {
      const tw = 16;
      const th = 10;
      return `<rect x="${tw / 2}" y="0" width="${Math.max(4, w - tw / 2)}" height="${h}" rx="4" fill="${f}" stroke="${s}" stroke-width="${sw}"/><rect x="0" y="${h * 0.22}" width="${tw}" height="${th}" fill="${f}" stroke="${s}" stroke-width="${sw}"/><rect x="0" y="${h * 0.6}" width="${tw}" height="${th}" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
    }
    case 'uml_lifeline': {
      const bh = Math.min(44, h * 0.34);
      return `<rect x="0" y="0" width="${w}" height="${bh}" rx="4" fill="${f}" stroke="${s}" stroke-width="${sw}"/><line x1="${w / 2}" y1="${bh}" x2="${w / 2}" y2="${h}" stroke="${s}" stroke-width="${sw}" stroke-dasharray="6 5"/>`;
    }
    case 'uml_initial':
      return `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2 - 2}" fill="${s}" stroke="${s}" stroke-width="${sw}"/>`;
    case 'uml_final':
      return `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2 - 2}" fill="none" stroke="${s}" stroke-width="${sw}"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.max(2, Math.min(w, h) / 2 - 7)}" fill="${s}"/>`;
    default:
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="8" fill="${f}" stroke="${s}" stroke-width="${sw}"/>`;
  }
}

/**
 * Tiny crisp SVG preview icon rendered inside the draw.io left accordion palette.
 */
export function ShapePaletteThumb({
  spec,
  darkMode,
}: {
  spec: DiagramShapeSpec;
  darkMode: boolean;
}) {
  const w = 34;
  const h = 24;
  const fill = resolveFillColor(spec.fill, darkMode);
  const stroke = spec.stroke === 'transparent' ? (darkMode ? '#A1A1AA' : '#52525B') : spec.stroke;
  const geom = buildShapeSvgGeometry(spec.shape, w, h, fill, stroke, 1.4);

  if (spec.shape === 'text') {
    return (
      <svg width={w + 4} height={h + 4} viewBox={`-2 -2 ${w + 4} ${h + 4}`} className="shrink-0">
        <text
          x={w / 2}
          y={h / 2 + 5}
          textAnchor="middle"
          fontSize={14}
          fontWeight={700}
          fill={darkMode ? '#E4E4E7' : '#27272A'}
        >
          Aa
        </text>
      </svg>
    );
  }

  return (
    <svg
      width={w + 4}
      height={h + 4}
      viewBox={`-2 -2 ${w + 4} ${h + 4}`}
      className="shrink-0"
      dangerouslySetInnerHTML={{ __html: geom }}
    />
  );
}

/**
 * Renders the SVG geometry + label (and optional UML/ERD compartments) of a DiagramNode on canvas.
 */
export function DiagramNodeVisual({
  node,
  darkMode,
  strokeOverride,
  strokeWidth,
}: {
  node: DiagramNode;
  darkMode: boolean;
  strokeOverride: string;
  strokeWidth: number;
}) {
  const fill = resolveFillColor(node.fill, darkMode);
  const geom = buildShapeSvgGeometry(node.shape, node.width, node.height, fill, strokeOverride, strokeWidth);
  const textCol = darkMode ? '#F4F4F5' : '#18181B';
  const mutedCol = darkMode ? '#A1A1AA' : '#52525B';

  const isStructured = isStructuredBoxShape(node.shape);
  const isContainer = node.shape === 'container' || node.shape === 'swimlane';
  const isActor = node.shape === 'uml_actor';
  const isLifeline = node.shape === 'uml_lifeline';
  const isKeyAttr = node.shape === 'erd_key_attr';
  const headerH = isStructured ? Math.min(34, node.height * 0.34) : isContainer ? Math.min(32, node.height * 0.28) : isLifeline ? Math.min(44, node.height * 0.34) : node.height;

  const titleLines = (node.label || '').split('\n');
  const detailLines = (node.details || '').split('\n').filter((l) => l.trim().length > 0);

  return (
    <>
      <g dangerouslySetInnerHTML={{ __html: geom }} />
      {isActor ? (
        <text
          x={node.width / 2}
          y={node.height - 4}
          textAnchor="middle"
          fontSize={node.fontSize || 11}
          fontWeight={600}
          fill={textCol}
          pointerEvents="none"
        >
          {node.label}
        </text>
      ) : isStructured ? (
        <>
          <text
            x={node.width / 2}
            y={headerH / 2 + 4}
            textAnchor="middle"
            fontSize={node.fontSize || 12}
            fontWeight={700}
            fill={textCol}
            pointerEvents="none"
          >
            {titleLines[0] || ''}
          </text>
          {detailLines.slice(0, 5).map((line, i) =>
            line.trim() === '---' ? (
              <line
                key={i}
                x1={6}
                y1={headerH + 14 + i * 16}
                x2={node.width - 6}
                y2={headerH + 14 + i * 16}
                stroke={strokeOverride}
                strokeOpacity={0.45}
                strokeWidth={1}
              />
            ) : (
              <text
                key={i}
                x={10}
                y={headerH + 18 + i * 16}
                textAnchor="start"
                fontSize={11}
                fontFamily="JetBrains Mono, ui-monospace, monospace"
                fill={mutedCol}
                pointerEvents="none"
              >
                {line}
              </text>
            )
          )}
        </>
      ) : (
        <text
          x={node.width / 2}
          y={
            isContainer || isLifeline
              ? headerH / 2 + 4
              : node.height / 2 + 4 - ((titleLines.length - 1) * 8)
          }
          textAnchor="middle"
          fontSize={node.fontSize || 13}
          fontWeight={600}
          textDecoration={isKeyAttr ? 'underline' : undefined}
          fill={textCol}
          pointerEvents="none"
        >
          {titleLines.map((ln, idx) => (
            <tspan key={idx} x={node.width / 2} dy={idx === 0 ? 0 : 16}>
              {ln}
            </tspan>
          ))}
        </text>
      )}
    </>
  );
}
