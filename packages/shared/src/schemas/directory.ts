/** What a public booking page shows: active departments and their bookable doctors. */
export interface DirectoryDoctorDto {
  id: string;
  fullName: string;
  title: string;
  departmentId: string | null;
  slotMinutes: number;
  requiresApproval: boolean;
}

export interface DirectoryDepartmentDto {
  id: string;
  name: string;
  description: string | null;
}

export interface HospitalDirectoryDto {
  departments: DirectoryDepartmentDto[];
  doctors: DirectoryDoctorDto[];
}
