const { DataTypes, Model } = require('sequelize');

class Listing extends Model {
    static init(sequelize) {
        return super.init({
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            token_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
            seller: { type: DataTypes.STRING(42), allowNull: false },
            price_units: { type: DataTypes.BIGINT, allowNull: false }, // AXC 6 decimals
            active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
            last_tx_hash: { type: DataTypes.STRING(66), allowNull: true }
        }, {
            sequelize,
            timestamps: true,
            modelName: 'Listing',
            tableName: 'listings',
            charset: 'utf8mb4',
            collate: 'utf8mb4_general_ci',
            indexes: [
                { unique: true, fields: ['token_id'] }
            ]
        });
    }

    static associate(models) {
        // No associations for now
    }
}

module.exports = Listing; 