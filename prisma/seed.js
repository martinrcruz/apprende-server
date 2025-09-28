const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Iniciando seed de la base de datos...');

  // Crear usuario administrador
  const adminEmail = 'admin@elearn.com';
  const adminPassword = 'admin123';
  
  // Verificar si el usuario admin ya existe
  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail }
  });

  if (existingAdmin) {
    console.log('✅ Usuario administrador ya existe:', adminEmail);
  } else {
    // Hash de la contraseña
    const hashedPassword = await bcrypt.hash(adminPassword, 12);

    // Crear usuario administrador
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        username: 'admin',
        password: hashedPassword,
        firstName: 'Administrador',
        lastName: 'Sistema',
        address: 'Dirección de prueba',
        city: 'Santiago',
        commune: 'Las Condes',
        age: 30,
        discipline: 'Tecnología',
        phone: '+56912345678',
        role: 'ADMIN',
        isActive: true
      }
    });

    console.log('✅ Usuario administrador creado exitosamente:');
    console.log('   Email:', admin.email);
    console.log('   Username:', admin.username);
    console.log('   Contraseña:', adminPassword);
    console.log('   Rol:', admin.role);
  }

  // Crear usuario estudiante de prueba
  const studentEmail = 'estudiante@elearn.com';
  const studentPassword = 'estudiante123';
  
  const existingStudent = await prisma.user.findUnique({
    where: { email: studentEmail }
  });

  if (existingStudent) {
    console.log('✅ Usuario estudiante ya existe:', studentEmail);
  } else {
    const hashedStudentPassword = await bcrypt.hash(studentPassword, 12);

    const student = await prisma.user.create({
      data: {
        email: studentEmail,
        username: 'estudiante',
        password: hashedStudentPassword,
        firstName: 'Juan',
        lastName: 'Pérez',
        address: 'Av. Principal 123',
        city: 'Santiago',
        commune: 'Providencia',
        age: 25,
        discipline: 'Programación',
        phone: '+56987654321',
        role: 'STUDENT',
        isActive: true
      }
    });

    console.log('✅ Usuario estudiante creado exitosamente:');
    console.log('   Email:', student.email);
    console.log('   Username:', student.username);
    console.log('   Contraseña:', studentPassword);
    console.log('   Rol:', student.role);
  }

  console.log('\n🎉 Seed completado exitosamente!');
  console.log('\n📋 Credenciales de acceso:');
  console.log('┌─────────────────────────────────────────────────────────┐');
  console.log('│                    ADMINISTRADOR                        │');
  console.log('├─────────────────────────────────────────────────────────┤');
  console.log('│ Email: admin@elearn.com                                │');
  console.log('│ Contraseña: admin123                                   │');
  console.log('└─────────────────────────────────────────────────────────┘');
  console.log('┌─────────────────────────────────────────────────────────┐');
  console.log('│                     ESTUDIANTE                          │');
  console.log('├─────────────────────────────────────────────────────────┤');
  console.log('│ Email: estudiante@elearn.com                           │');
  console.log('│ Contraseña: estudiante123                              │');
  console.log('└─────────────────────────────────────────────────────────┘');
}

main()
  .catch((e) => {
    console.error('❌ Error durante el seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
