const mongoose = require('mongoose');

// Campos que não existem no modelo são descartados dos filtros de busca
mongoose.set('strictQuery', true);

const connectDB = async () => {
    try {
        const conn = await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 30000, // 30 segundos timeout
            socketTimeoutMS: 45000, // 45 segundos timeout
            maxPoolSize: 10, // Máximo de conexões no pool
            retryWrites: true,
            w: 'majority'
        });

        console.log(`MongoDB Connected: ${conn.connection.host}`);
    } catch (error) {
        console.error(`Error: ${error.message}`);
        process.exit(1);
    }
};

module.exports = connectDB;